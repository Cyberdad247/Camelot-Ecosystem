// SPDX-License-Identifier: MIT
// Command s26-uplink drains the S26 edge spool to the Camelot hub.
//
// Events are appended to a local spool first. The spool has a byte cap; when
// it is full the oldest events are dropped so the phone disk and RAM stay
// bounded. Flush posts events as NDJSON with a bearer token, one batch at a
// time. Only events the hub accepts (2xx) leave the spool; on a failure the
// spool keeps them for the next pass, and the loop retries with exponential
// backoff plus jitter. Batches can be gzip-compressed (opt-in).
package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"math/rand"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"
)

// DefaultSpoolMaxBytes caps the on-disk spool so memory and disk stay bounded.
const DefaultSpoolMaxBytes = 8 << 20

// Spool is an append-only local queue. Each line is one base64 event.
// The spool holds at most maxBytes; Append drops the oldest lines first.
type Spool struct {
	mu       sync.Mutex
	path     string
	maxBytes int64
	dropped  uint64
}

// NewSpool creates a spool with the default byte cap.
func NewSpool(path string) *Spool {
	return &Spool{path: path, maxBytes: DefaultSpoolMaxBytes}
}

// NewSpoolWithLimit creates a spool with an explicit byte cap (<=0 means default).
func NewSpoolWithLimit(path string, maxBytes int64) *Spool {
	if maxBytes <= 0 {
		maxBytes = DefaultSpoolMaxBytes
	}
	return &Spool{path: path, maxBytes: maxBytes}
}

func (s *Spool) Append(evt []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.maxBytes <= 0 {
		s.maxBytes = DefaultSpoolMaxBytes
	}
	f, err := os.OpenFile(s.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o640)
	if err != nil {
		return err
	}
	line := base64.RawStdEncoding.EncodeToString(evt) + "\n"
	if _, err := f.WriteString(line); err != nil {
		f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if info, err := os.Stat(s.path); err == nil && info.Size() > s.maxBytes {
		return s.trimLocked()
	}
	return nil
}

// trimLocked drops the oldest raw lines until the file is at or below maxBytes.
// The newest line is always kept (even if a single event exceeds the cap).
func (s *Spool) trimLocked() error {
	data, err := os.ReadFile(s.path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	lines := strings.Split(string(data), "\n")
	// Drop the trailing empty element from the final newline.
	if len(lines) > 0 && lines[len(lines)-1] == "" {
		lines = lines[:len(lines)-1]
	}
	total := int64(len(data))
	dropped := uint64(0)
	for len(lines) > 1 && total > s.maxBytes {
		total -= int64(len(lines[0]) + 1)
		lines = lines[1:]
		dropped++
	}
	if dropped == 0 {
		return nil
	}
	var b strings.Builder
	for _, ln := range lines {
		b.WriteString(ln)
		b.WriteByte('\n')
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, []byte(b.String()), 0o640); err != nil {
		return err
	}
	if err := os.Rename(tmp, s.path); err != nil {
		return err
	}
	s.dropped += dropped
	return nil
}

func (s *Spool) ReadAll() ([][]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.readAllLocked()
}

func (s *Spool) readAllLocked() ([][]byte, error) {
	data, err := os.ReadFile(s.path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}
	var out [][]byte
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		evt, err := base64.RawStdEncoding.DecodeString(line)
		if err != nil {
			return nil, fmt.Errorf("spool: bad line: %w", err)
		}
		out = append(out, evt)
	}
	return out, nil
}

// replace rewrites the spool atomically with the given events.
func (s *Spool) replace(events [][]byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.replaceLocked(events)
}

func (s *Spool) replaceLocked(events [][]byte) error {
	var b strings.Builder
	for _, evt := range events {
		b.WriteString(base64.RawStdEncoding.EncodeToString(evt))
		b.WriteByte('\n')
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, []byte(b.String()), 0o640); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

// HealthHandler serves read-only interface-node telemetry for the S26 uplink.
func HealthHandler(spool *Spool) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		spoolBytes := int64(0)
		if spool != nil {
			if info, err := os.Stat(spool.path); err == nil {
				spoolBytes = info.Size()
			}
		}
		payload := map[string]any{
			"status":            "ok",
			"node_id":           "s26-uplink",
			"role":              "edge-command-center",
			"pending":           spool.Pending(),
			"dropped":           spool.Dropped(),
			"spool_bytes":       spoolBytes,
			"secretsSerialized": false,
			"schemaVersion":     "interface-node/1",
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(payload)
	})
	return mux
}

// Pending returns the number of spooled events.
func (s *Spool) Pending() int {
	events, err := s.ReadAll()
	if err != nil {
		return 0
	}
	return len(events)
}

// Dropped returns how many oldest events were dropped because of the cap.
func (s *Spool) Dropped() uint64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.dropped
}

// Uplink posts spooled events to the hub.
type Uplink struct {
	Spool    *Spool
	URL      string
	Token    string
	Client   *http.Client
	MaxBatch int
	Gzip     bool
}

func NewUplink(spool *Spool, url, token string) (*Uplink, error) {
	if spool == nil || url == "" || token == "" {
		return nil, errors.New("uplink: spool, hub URL, and token are required")
	}
	return &Uplink{
		Spool:    spool,
		URL:      url,
		Token:    token,
		Client:   &http.Client{Timeout: 10 * time.Second},
		MaxBatch: 64,
	}, nil
}

// Flush sends pending events in order. Events accepted by the hub leave the
// spool; the first failed batch stops the pass and stays spooled. The spool
// lock is held for the pass so a concurrent Append cannot be lost.
func (u *Uplink) Flush(ctx context.Context) (int, error) {
	u.Spool.mu.Lock()
	defer u.Spool.mu.Unlock()

	events, err := u.Spool.readAllLocked()
	if err != nil {
		return 0, err
	}
	if len(events) == 0 {
		return 0, nil
	}
	client := u.Client
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	batch := u.MaxBatch
	if batch <= 0 {
		batch = 64
	}
	sent := 0
	for start := 0; start < len(events); start += batch {
		end := start + batch
		if end > len(events) {
			end = len(events)
		}
		if err := u.post(ctx, client, events[start:end]); err != nil {
			if sent > 0 {
				_ = u.Spool.replaceLocked(events[sent:])
			}
			return sent, err
		}
		sent = end
	}
	if err := u.Spool.replaceLocked(nil); err != nil {
		return sent, err
	}
	return sent, nil
}

func (u *Uplink) post(ctx context.Context, client *http.Client, batch [][]byte) error {
	var body bytes.Buffer
	for _, evt := range batch {
		body.Write(evt)
		body.WriteByte('\n')
	}
	var payload io.Reader = &body
	compressed := false
	if u.Gzip {
		var gz bytes.Buffer
		zw := gzip.NewWriter(&gz)
		if _, err := zw.Write(body.Bytes()); err != nil {
			return err
		}
		if err := zw.Close(); err != nil {
			return err
		}
		payload = &gz
		compressed = true
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u.URL, payload)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-ndjson")
	req.Header.Set("Authorization", "Bearer "+u.Token)
	if compressed {
		req.Header.Set("Content-Encoding", "gzip")
	}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("uplink: hub returned HTTP %d", resp.StatusCode)
	}
	return nil
}

// backoffDelay returns the wait before retry number failures (1-based):
// base * 2^(failures-1), capped at maxBackoff, then jittered by +/-20%.
// rnd must return a value in [0,1).
func backoffDelay(base, maxBackoff time.Duration, failures int, rnd func() float64) time.Duration {
	if base <= 0 {
		base = 10 * time.Second
	}
	if maxBackoff < base {
		maxBackoff = base
	}
	if failures < 1 {
		failures = 1
	}
	delay := base
	for i := 1; i < failures; i++ {
		if delay >= maxBackoff/2 {
			delay = maxBackoff
			break
		}
		delay *= 2
	}
	if delay > maxBackoff {
		delay = maxBackoff
	}
	jitter := 0.8 + 0.4*rnd()
	jittered := time.Duration(float64(delay) * jitter)
	if jittered > maxBackoff {
		jittered = maxBackoff
	}
	if jittered < 0 {
		jittered = 0
	}
	return jittered
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func envBool(key string, def bool) bool {
	v := strings.ToLower(strings.TrimSpace(os.Getenv(key)))
	switch v {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	}
	return def
}

func envInt64(key string, def int64) int64 {
	if v := os.Getenv(key); v != "" {
		var n int64
		if _, err := fmt.Sscanf(v, "%d", &n); err == nil && n > 0 {
			return n
		}
	}
	return def
}

func main() {
	url := flag.String("hub", envOr("CAMELOT_HUB_URL", ""), "hub ingest URL")
	token := flag.String("token", envOr("CAMELOT_HUB_TOKEN", ""), "hub bearer token")
	spoolPath := flag.String("spool", envOr("CAMELOT_UPLINK_SPOOL", "/data/data/com.termux/files/home/.camelot/s26-spool.ndjson"), "spool file")
	interval := flag.Duration("interval", 10*time.Second, "flush interval on success")
	maxBackoff := flag.Duration("max-backoff", 2*time.Minute, "maximum wait between retries")
	gzipBatches := flag.Bool("gzip", envBool("CAMELOT_UPLINK_GZIP", false), "gzip-compress batches (Content-Encoding: gzip)")
	spoolMax := flag.Int64("spool-max-bytes", envInt64("CAMELOT_UPLINK_SPOOL_MAX_BYTES", DefaultSpoolMaxBytes), "spool byte cap; oldest events are dropped first")
	healthAddr := flag.String("health-addr", envOr("CAMELOT_UPLINK_HEALTH_ADDR", ""), "optional health HTTP listen address (empty disables)")
	flag.Parse()

	spool := NewSpoolWithLimit(*spoolPath, *spoolMax)
	uplink, err := NewUplink(spool, *url, *token)
	if err != nil {
		log.Fatalf("s26-uplink: %v", err)
	}
	uplink.Gzip = *gzipBatches
	for _, evt := range flag.Args() {
		if err := spool.Append([]byte(evt)); err != nil {
			log.Fatalf("s26-uplink: spool: %v", err)
		}
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if *healthAddr != "" {
		healthSrv := &http.Server{
			Addr:              *healthAddr,
			Handler:           HealthHandler(spool),
			ReadHeaderTimeout: 5 * time.Second,
			ReadTimeout:       10 * time.Second,
			WriteTimeout:      10 * time.Second,
			IdleTimeout:       60 * time.Second,
		}
		go func() {
			<-ctx.Done()
			shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			_ = healthSrv.Shutdown(shutdownCtx)
		}()
		go func() {
			if err := healthSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				log.Printf("s26-uplink: health: %v", err)
			}
		}()
		log.Printf("s26-uplink health on %s/health", *healthAddr)
	}

	base := *interval
	if base <= 0 {
		base = 10 * time.Second
	}
	rnd := rand.New(rand.NewSource(time.Now().UnixNano()))
	failures := 0
	for {
		n, err := uplink.Flush(ctx)
		wait := base
		if err != nil {
			failures++
			wait = backoffDelay(base, *maxBackoff, failures, rnd.Float64)
			log.Printf("s26-uplink: sent=%d pending=%d dropped=%d retry_in=%s err=%v",
				n, spool.Pending(), spool.Dropped(), wait.Round(time.Millisecond), err)
		} else {
			if n > 0 {
				log.Printf("s26-uplink: sent=%d pending=%d dropped=%d", n, spool.Pending(), spool.Dropped())
			}
			failures = 0
		}
		timer := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
	}
}
