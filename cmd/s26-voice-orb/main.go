// SPDX-License-Identifier: MIT
// Command s26-voice-orb receives 7-byte SAC voice frames over UDP, repairs up
// to 3 bit errors per Golay word, and echoes the clean frame back.
//
// A packet may carry one frame or several 7-byte frames back to back. Each
// frame is decoded on its own: accepted frames are echoed clean, rejected
// frames are dropped. If no frame in the packet is accepted there is no reply.
// A packet whose length is not a positive multiple of 7 bytes is malformed, a
// non-zero reserved flag byte (bits 48..55) is refused, and an uncorrectable
// Golay word (e.g. 4-bit error) is refused.
//
// On Linux the service can open several UDP sockets with SO_REUSEPORT so each
// worker has its own receive queue. On other systems it falls back to one
// socket with several reader goroutines.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"camelot/kernel/sonus"
)

// maxFramesPerPacket bounds one UDP datagram to 448 bytes of SAC frames.
const maxFramesPerPacket = 64

// Stats counts orb packet outcomes.
type Stats struct {
	Accepted              uint64
	Repaired              uint64
	RejectedMalformed     uint64
	RejectedReserved      uint64
	RejectedUncorrectable uint64
}

// Orb decodes SAC frames and records lock-free sharded counters.
type Orb struct {
	accepted              atomic.Uint64
	repaired              atomic.Uint64
	rejectedMalformed     atomic.Uint64
	rejectedReserved      atomic.Uint64
	rejectedUncorrectable atomic.Uint64
}

// HandlePacket decodes one UDP payload. On success it returns the re-encoded
// clean frame(s) concatenated; on rejection it returns a descriptive error.
func (o *Orb) HandlePacket(pkt []byte) ([]byte, error) {
	if len(pkt) == 0 || len(pkt)%sonus.FrameBytes != 0 {
		o.rejectedMalformed.Add(1)
		return nil, fmt.Errorf("voice-orb: packet length %d is not a multiple of %d", len(pkt), sonus.FrameBytes)
	}
	frames := len(pkt) / sonus.FrameBytes
	if frames > maxFramesPerPacket {
		o.rejectedMalformed.Add(1)
		return nil, fmt.Errorf("voice-orb: packet has %d frames (max %d)", frames, maxFramesPerPacket)
	}

	out := make([]byte, 0, len(pkt))
	var firstErr error
	accepted := 0
	for i := 0; i < frames; i++ {
		seg := pkt[i*sonus.FrameBytes : (i+1)*sonus.FrameBytes]
		var frame [sonus.FrameBytes]byte
		copy(frame[:], seg)
		decoded, err := sonus.Decode(frame)
		if err != nil {
			var fe *sonus.FrameError
			if errors.As(err, &fe) && fe.Kind == sonus.KindReservedBitsSet {
				o.rejectedReserved.Add(1)
			} else {
				o.rejectedUncorrectable.Add(1)
			}
			if firstErr == nil {
				firstErr = err
			}
			continue
		}
		accepted++
		o.accepted.Add(1)
		if decoded.Repairs > 0 {
			o.repaired.Add(1)
		}
		clean := sonus.Encode(decoded.Payload)
		out = append(out, clean[:]...)
	}
	if accepted == 0 {
		return nil, firstErr
	}
	return out, nil
}

// Stats returns a snapshot of the counters.
func (o *Orb) Stats() Stats {
	return Stats{
		Accepted:              o.accepted.Load(),
		Repaired:              o.repaired.Load(),
		RejectedMalformed:     o.rejectedMalformed.Load(),
		RejectedReserved:      o.rejectedReserved.Load(),
		RejectedUncorrectable: o.rejectedUncorrectable.Load(),
	}
}

func (o *Orb) metricsText() string {
	s := o.Stats()
	var b strings.Builder
	names := []struct {
		name string
		val  uint64
	}{
		{"camelot_voice_orb_accepted_total", s.Accepted},
		{"camelot_voice_orb_repaired_total", s.Repaired},
		{"camelot_voice_orb_rejected_malformed_total", s.RejectedMalformed},
		{"camelot_voice_orb_rejected_reserved_total", s.RejectedReserved},
		{"camelot_voice_orb_rejected_uncorrectable_total", s.RejectedUncorrectable},
	}
	for _, m := range names {
		b.WriteString(m.name)
		b.WriteByte(' ')
		b.WriteString(strconv.FormatUint(m.val, 10))
		b.WriteByte('\n')
	}
	return b.String()
}

// HealthHandler serves read-only interface-node telemetry for one orb.
func HealthHandler(orb *Orb) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		s := orb.Stats()
		payload := map[string]any{
			"status":                 "ok",
			"node_id":                "s26-voice-orb",
			"role":                   "edge-command-center",
			"accepted":               s.Accepted,
			"repaired":               s.Repaired,
			"rejected_malformed":     s.RejectedMalformed,
			"rejected_reserved":      s.RejectedReserved,
			"rejected_uncorrectable": s.RejectedUncorrectable,
			"secretsSerialized":      false,
			"schemaVersion":          "interface-node/1",
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(payload)
	})
	return mux
}

// MetricsHandler serves /metrics and /health for one orb.
func MetricsHandler(orb *Orb) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/metrics", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
		_, _ = w.Write([]byte(orb.metricsText()))
	})
	mux.Handle("/health", HealthHandler(orb))
	return mux
}

func serveLoop(ctx context.Context, conn net.PacketConn, orb *Orb) error {
	buf := make([]byte, 2048)
	for {
		n, addr, err := conn.ReadFrom(buf)
		if err != nil {
			if ctx.Err() != nil {
				return nil
			}
			var ne net.Error
			if errors.As(err, &ne) && ne.Timeout() {
				continue
			}
			return err
		}
		if n == 0 {
			continue
		}
		reply, err := orb.HandlePacket(buf[:n])
		if err != nil {
			continue
		}
		if _, err := conn.WriteTo(reply, addr); err != nil && ctx.Err() == nil {
			log.Printf("voice-orb: write reply: %v", err)
		}
	}
}

// ServeConnWorkers runs workers reader goroutines on one PacketConn until ctx
// is cancelled. PacketConn reads and writes are safe for concurrent use.
func ServeConnWorkers(ctx context.Context, conn net.PacketConn, orb *Orb, workers int) error {
	if workers < 1 {
		workers = 1
	}
	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	closeOnce := sync.Once{}
	closeConn := func() {
		closeOnce.Do(func() { _ = conn.Close() })
	}
	go func() {
		<-runCtx.Done()
		closeConn()
	}()

	var (
		mu       sync.Mutex
		firstErr error
		wg       sync.WaitGroup
	)
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := serveLoop(runCtx, conn, orb); err != nil {
				mu.Lock()
				if firstErr == nil {
					firstErr = err
				}
				mu.Unlock()
				cancel()
			}
		}()
	}
	wg.Wait()
	mu.Lock()
	defer mu.Unlock()
	if ctx.Err() != nil {
		return nil
	}
	return firstErr
}

// ServeConn reads UDP packets from conn until ctx is cancelled.
func ServeConn(ctx context.Context, conn net.PacketConn, orb *Orb) error {
	return ServeConnWorkers(ctx, conn, orb, 1)
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func envInt(key string, def int) int {
	if v := os.Getenv(key); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return n
		}
	}
	return def
}

// openListeners opens workers SO_REUSEPORT sockets when possible, otherwise a
// single socket served by multiple reader goroutines.
func openListeners(addr string, workers int) ([]net.PacketConn, error) {
	if workers > 1 {
		conns := make([]net.PacketConn, 0, workers)
		for i := 0; i < workers; i++ {
			c, err := listenUDPReusePort(addr)
			if err != nil {
				for _, open := range conns {
					_ = open.Close()
				}
				log.Printf("voice-orb: SO_REUSEPORT unavailable (%v); using one socket with %d readers", err, workers)
				break
			}
			conns = append(conns, c)
		}
		if len(conns) == workers {
			return conns, nil
		}
	}
	c, err := net.ListenPacket("udp", addr)
	if err != nil {
		return nil, err
	}
	return []net.PacketConn{c}, nil
}

func main() {
	addr := flag.String("listen", envOr("CAMELOT_VOICE_ORB_ADDR", ":40000"), "UDP listen address")
	workers := flag.Int("workers", envInt("CAMELOT_VOICE_ORB_WORKERS", 2), "number of UDP reader workers")
	metricsAddr := flag.String("metrics", envOr("CAMELOT_VOICE_ORB_METRICS_ADDR", ""), "optional metrics listen address (empty disables)")
	flag.Parse()
	if *workers < 1 {
		*workers = 1
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	orb := &Orb{}

	var metricsSrv *http.Server
	if *metricsAddr != "" {
		metricsSrv = &http.Server{
			Addr:              *metricsAddr,
			Handler:           MetricsHandler(orb),
			ReadHeaderTimeout: 5 * time.Second,
			ReadTimeout:       10 * time.Second,
			WriteTimeout:      10 * time.Second,
			IdleTimeout:       60 * time.Second,
		}
		go func() {
			<-ctx.Done()
			shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			_ = metricsSrv.Shutdown(shutdownCtx)
		}()
		go func() {
			if err := metricsSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				log.Printf("voice-orb: metrics: %v", err)
			}
		}()
		log.Printf("voice-orb metrics on %s/metrics", *metricsAddr)
	}

	go func() {
		t := time.NewTicker(60 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				s := orb.Stats()
				log.Printf("voice-orb: accepted=%d repaired=%d rejected_reserved=%d rejected_uncorrectable=%d rejected_malformed=%d",
					s.Accepted, s.Repaired, s.RejectedReserved, s.RejectedUncorrectable, s.RejectedMalformed)
			}
		}
	}()

	conns, err := openListeners(*addr, *workers)
	if err != nil {
		log.Fatalf("voice-orb: listen: %v", err)
	}
	readersPerConn := *workers
	if len(conns) > 1 {
		readersPerConn = 1
	}
	log.Printf("voice-orb listening on udp %s (workers=%d sockets=%d gomaxprocs=%d)",
		conns[0].LocalAddr(), *workers, len(conns), runtime.GOMAXPROCS(0))

	errCh := make(chan error, len(conns))
	for _, c := range conns {
		go func(c net.PacketConn) {
			errCh <- ServeConnWorkers(ctx, c, orb, readersPerConn)
		}(c)
	}
	for range conns {
		if err := <-errCh; err != nil {
			log.Fatalf("voice-orb: %v", err)
		}
	}
}
