// SPDX-License-Identifier: MIT
// Command bifrost-router serves the Bifrost FFI gate on :4433.
//
// Routes:
//   - GET /health      : unauthenticated liveness probe
//   - GET /metrics     : Prometheus text metrics (bind on the internal network)
//   - POST /ffi/echo   : gated route (rate limit + Gate 1 lease + Gate 2 AgentArmor)
//
// Environment:
//
//	CAMELOT_BIFROST_ADDR             listen address (default ":4433")
//	CAMELOT_LEASE_KEY                HMAC key for v1 lease tokens (required)
//	CAMELOT_OPERATOR_TOKEN           HUMAN_GATE operator token (optional; empty keeps gate closed)
//	CAMELOT_REVOCATION_REDIS         shared revocation store host:port or redis:// URL (optional)
//	CAMELOT_REVOCATION_REDIS_PASSWORD Redis password (optional)
//	CAMELOT_REVOCATION_REDIS_PREFIX  Redis key prefix (default "camelot:lease:revoked:")
//	CAMELOT_RATE_LIMIT_RPS           per-Knight requests/sec (default 50; 0 disables)
//	CAMELOT_RATE_LIMIT_BURST         per-Knight burst (default 100)
package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"camelot/kernel/bifrost"
	"camelot/kernel/sentinel"
)

const serviceName = "camelot-bifrost-router"

// NewHandler builds the router handler. The gate guards every /ffi route.
func NewHandler(gate *bifrost.Gate) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "service": serviceName})
	})
	mux.HandleFunc("/metrics", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
		_, _ = w.Write([]byte(gate.MetricsText()))
	})
	echo := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"service": serviceName,
			"routed":  true,
			"knight":  r.Header.Get("X-Camelot-Knight"),
			"cap":     r.Header.Get("X-Camelot-Capability"),
		})
	})
	mux.Handle("/ffi/echo", gate.Middleware(echo))
	return mux
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func main() {
	addr := os.Getenv("CAMELOT_BIFROST_ADDR")
	if addr == "" {
		addr = ":4433"
	}
	key := os.Getenv("CAMELOT_LEASE_KEY")
	if key == "" {
		log.Fatalf("%s: CAMELOT_LEASE_KEY is required (refusing to start without lease verification)", serviceName)
	}
	leases := sentinel.NewLeaseValidator([]byte(key))
	if redisAddr := os.Getenv("CAMELOT_REVOCATION_REDIS"); redisAddr != "" {
		store := sentinel.NewRedisRevocationStore(
			sentinel.ParseRedisAddr(redisAddr),
			os.Getenv("CAMELOT_REVOCATION_REDIS_PASSWORD"),
		)
		if prefix := os.Getenv("CAMELOT_REVOCATION_REDIS_PREFIX"); prefix != "" {
			store.Prefix = prefix
		}
		leases.SetRevocationStore(store)
		log.Printf("%s using shared Redis revocation store at %s", serviceName, store.Addr)
	}
	armor := sentinel.NewAgentArmor(os.Getenv("CAMELOT_OPERATOR_TOKEN"))
	gate := bifrost.NewGate(leases, armor)
	rps := envFloat("CAMELOT_RATE_LIMIT_RPS", 50)
	burst := envInt("CAMELOT_RATE_LIMIT_BURST", 100)
	if rps > 0 {
		gate.SetRateLimiter(bifrost.NewRateLimiter(rps, burst))
	}

	srv := &http.Server{
		Addr:              addr,
		Handler:           NewHandler(gate),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdownCtx)
	}()

	log.Printf("%s listening on %s (rate limit %.1f rps/burst %d)", serviceName, addr, rps, burst)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("%s: %v", serviceName, err)
	}
}

func envFloat(name string, def float64) float64 {
	if v := os.Getenv(name); v != "" {
		if f, err := strconv.ParseFloat(v, 64); err == nil && f >= 0 {
			return f
		}
	}
	return def
}

func envInt(name string, def int) int {
	if v := os.Getenv(name); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return n
		}
	}
	return def
}
