// SPDX-License-Identifier: MIT
// Command hermes-prime is the VPS hub dual-tunnel relay with a write-ahead log.
//
// Each payload is appended to a SHA-256 hash-chained WAL and fsynced BEFORE it
// is sent. Concurrent appends share one fsync (group commit), but no caller
// returns before its own record is on disk. The relay tries the primary tunnel,
// then the secondary tunnel. A record is acked only after one tunnel accepts
// it. Unacked records are served from an in-memory index (no full-file rescan)
// and replayed on the next `Replay` pass. When the WAL grows past MaxBytes it is
// compacted to the unacked records only, so the file stays bounded.
package main

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

const hashSeed = "0000000000000000000000000000000000000000000000000000000000000000"

const (
	// DefaultMaxWALBytes triggers compaction of fully handled prefix records.
	DefaultMaxWALBytes = 8 << 20
	// DefaultBatchSize caps how many concurrent appends share one fsync.
	DefaultBatchSize = 64
)

// Record is one WAL entry.
type Record struct {
	Seq     uint64 `json:"seq"`
	Prev    string `json:"prev"`
	Hash    string `json:"hash"`
	Payload []byte `json:"payload"`
}

func recordHash(seq uint64, prev string, payload []byte) string {
	h := sha256.New()
	fmt.Fprintf(h, "%d|%s|", seq, prev)
	h.Write(payload)
	return hex.EncodeToString(h.Sum(nil))
}

func encodeRecord(r Record) string {
	return fmt.Sprintf("%d %s %s %s\n", r.Seq, r.Prev, r.Hash,
		base64.RawStdEncoding.EncodeToString(r.Payload))
}

func parseRecord(line string) (Record, error) {
	parts := strings.Fields(line)
	if len(parts) != 4 {
		return Record{}, errors.New("wal: record must have 4 fields")
	}
	seq, err := strconv.ParseUint(parts[0], 10, 64)
	if err != nil {
		return Record{}, errors.New("wal: bad seq")
	}
	payload, err := base64.RawStdEncoding.DecodeString(parts[3])
	if err != nil {
		return Record{}, errors.New("wal: bad payload encoding")
	}
	return Record{Seq: seq, Prev: parts[1], Hash: parts[2], Payload: payload}, nil
}

// ReadRecords reads and checks the full chain. Any tamper breaks the chain.
func ReadRecords(path string) ([]Record, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	var out []Record
	prev := hashSeed
	var wantSeq uint64 = 1
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 64*1024), 1024*1024)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		r, err := parseRecord(line)
		if err != nil {
			return nil, err
		}
		if r.Seq != wantSeq {
			return nil, fmt.Errorf("wal: seq gap at %d (want %d)", r.Seq, wantSeq)
		}
		if r.Prev != prev {
			return nil, fmt.Errorf("wal: prev hash mismatch at seq %d", r.Seq)
		}
		if recordHash(r.Seq, r.Prev, r.Payload) != r.Hash {
			return nil, fmt.Errorf("wal: record hash mismatch at seq %d", r.Seq)
		}
		out = append(out, r)
		prev = r.Hash
		wantSeq++
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

// VerifyWAL checks the hash chain of a WAL file.
func VerifyWAL(path string) error {
	_, err := ReadRecords(path)
	return err
}

// WALOptions tunes the write-ahead log. Zero values use the defaults.
type WALOptions struct {
	// MaxBytes triggers compaction after ack when the file reaches this size.
	MaxBytes int64
	// BatchSize is the maximum number of pending appends sharing one fsync.
	BatchSize int
}

// WALStats is a snapshot of WAL counters for metrics.
type WALStats struct {
	Records     int
	Unacked     int
	Bytes       int64
	Acked       uint64
	LastSeq     uint64
	Appended    uint64
	SyncBatches uint64
	Compactions uint64
}

type appendReq struct {
	payload []byte
	resp    chan appendResult
}

type appendResult struct {
	rec Record
	err error
}

var errWALClosed = errors.New("wal: closed")

// WAL is an append-fsync write-ahead log with an ack cursor, an in-memory
// record index, group-commit fsync, and bounded compaction.
type WAL struct {
	path      string
	ackPath   string
	maxBytes  int64
	batchSize int

	mu          sync.Mutex
	file        *os.File
	lastSeq     uint64
	lastHash    string
	acked       uint64
	records     []Record
	size        int64
	closed      bool
	broken      error
	appended    uint64
	syncBatches uint64
	compactions uint64

	reqCh chan appendReq
	done  chan struct{}
	wg    sync.WaitGroup
}

// OpenWAL opens a WAL with default options.
func OpenWAL(path string) (*WAL, error) {
	return OpenWALWithOptions(path, WALOptions{})
}

// OpenWALWithOptions opens (or creates) a WAL. The file is verified at open.
func OpenWALWithOptions(path string, opts WALOptions) (*WAL, error) {
	if opts.MaxBytes <= 0 {
		opts.MaxBytes = DefaultMaxWALBytes
	}
	if opts.BatchSize <= 0 {
		opts.BatchSize = DefaultBatchSize
	}
	w := &WAL{
		path:      path,
		ackPath:   path + ".ack",
		maxBytes:  opts.MaxBytes,
		batchSize: opts.BatchSize,
		lastHash:  hashSeed,
		reqCh:     make(chan appendReq, opts.BatchSize*4),
		done:      make(chan struct{}),
	}
	recs, err := ReadRecords(path)
	if err == nil {
		w.records = recs
		if len(recs) > 0 {
			w.lastSeq = recs[len(recs)-1].Seq
			w.lastHash = recs[len(recs)-1].Hash
		}
		if info, statErr := os.Stat(path); statErr == nil {
			w.size = info.Size()
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o750); err != nil {
		return nil, err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o640)
	if err != nil {
		return nil, err
	}
	w.file = f
	if b, err := os.ReadFile(w.ackPath); err == nil {
		if n, err := strconv.ParseUint(strings.TrimSpace(string(b)), 10, 64); err == nil {
			w.acked = n
		}
	}
	w.wg.Add(1)
	go w.run()
	return w, nil
}

func (w *WAL) run() {
	defer w.wg.Done()
	for {
		var first appendReq
		select {
		case <-w.done:
			w.failQueued()
			return
		case first = <-w.reqCh:
		}
		batch := []appendReq{first}
	drain:
		for len(batch) < w.batchSize {
			select {
			case r := <-w.reqCh:
				batch = append(batch, r)
			default:
				break drain
			}
		}
		w.writeBatch(batch)
	}
}

func (w *WAL) failQueued() {
	for {
		select {
		case r := <-w.reqCh:
			r.resp <- appendResult{err: errWALClosed}
		default:
			return
		}
	}
}

func (w *WAL) writeBatch(batch []appendReq) {
	w.mu.Lock()
	recs := make([]Record, len(batch))
	seq := w.lastSeq
	prev := w.lastHash
	var sb strings.Builder
	for i, r := range batch {
		seq++
		rec := Record{Seq: seq, Prev: prev, Payload: r.payload}
		rec.Hash = recordHash(rec.Seq, rec.Prev, rec.Payload)
		recs[i] = rec
		prev = rec.Hash
		sb.WriteString(encodeRecord(rec))
	}

	err := w.broken
	if err == nil {
		if _, err = w.file.WriteString(sb.String()); err == nil {
			err = w.file.Sync()
		}
		if err != nil {
			// A partial write can corrupt the tail; stop accepting writes.
			w.broken = err
		} else {
			w.lastSeq = seq
			w.lastHash = prev
			w.size += int64(sb.Len())
			w.records = append(w.records, recs...)
			w.appended += uint64(len(batch))
			w.syncBatches++
		}
	}
	w.mu.Unlock()

	for i, r := range batch {
		r.resp <- appendResult{rec: recs[i], err: err}
	}
}

// Append writes and fsyncs one record before returning. Concurrent callers
// share one fsync, but each caller waits until its record is durable.
func (w *WAL) Append(payload []byte) (Record, error) {
	req := appendReq{
		payload: append([]byte(nil), payload...),
		resp:    make(chan appendResult, 1),
	}
	select {
	case <-w.done:
		return Record{}, errWALClosed
	default:
	}
	select {
	case w.reqCh <- req:
	case <-w.done:
		return Record{}, errWALClosed
	}
	select {
	case res := <-req.resp:
		return res.rec, res.err
	case <-w.done:
		// The writer may still be finishing our fsync; give it a moment.
		select {
		case res := <-req.resp:
			return res.rec, res.err
		case <-time.After(50 * time.Millisecond):
			return Record{}, errWALClosed
		}
	}
}

func writeAckFile(path string, seq uint64) error {
	tmp := path + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o640)
	if err != nil {
		return err
	}
	if _, err := f.WriteString(strconv.FormatUint(seq, 10) + "\n"); err != nil {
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
	if err := os.Rename(tmp, path); err != nil {
		return err
	}
	return nil
}

// Ack durably records that every record with seq <= seq was forwarded, then
// compacts the WAL if it is at or above MaxBytes.
func (w *WAL) Ack(seq uint64) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if seq <= w.acked {
		return nil
	}
	if err := writeAckFile(w.ackPath, seq); err != nil {
		return err
	}
	w.acked = seq
	if w.maxBytes > 0 && w.size >= w.maxBytes {
		return w.compactLocked()
	}
	return nil
}

// compactLocked rewrites the WAL with only the unacked records, re-chained
// from seq 1. The ack cursor is reset to 0 first so a crash at any point can
// only cause duplicate replay (at-least-once), never silent loss.
func (w *WAL) compactLocked() error {
	keep := w.unackedLocked()

	// Reset ack first: replaying extra records is safe, skipping is not.
	if err := writeAckFile(w.ackPath, 0); err != nil {
		return err
	}
	w.acked = 0

	var sb strings.Builder
	prev := hashSeed
	var seq uint64
	renum := make([]Record, len(keep))
	for i, r := range keep {
		seq++
		rec := Record{Seq: seq, Prev: prev, Payload: r.Payload}
		rec.Hash = recordHash(rec.Seq, rec.Prev, rec.Payload)
		renum[i] = rec
		prev = rec.Hash
		sb.WriteString(encodeRecord(rec))
	}

	tmp := w.path + ".compact"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o640)
	if err != nil {
		return err
	}
	if _, err := f.WriteString(sb.String()); err != nil {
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
	// Close the old handle before rename (Windows refuses rename over an open file).
	if w.file != nil {
		_ = w.file.Close()
		w.file = nil
	}
	if err := os.Rename(tmp, w.path); err != nil {
		// Reopen the old WAL so later operations still work.
		w.file, _ = os.OpenFile(w.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o640)
		return err
	}
	nf, err := os.OpenFile(w.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o640)
	if err != nil {
		w.file = nil
		return err
	}
	w.file = nf
	w.records = renum
	w.lastSeq = seq
	w.lastHash = prev
	w.size = int64(sb.Len())
	w.compactions++
	return nil
}

func (w *WAL) unackedLocked() []Record {
	idx := sort.Search(len(w.records), func(i int) bool { return w.records[i].Seq > w.acked })
	return w.records[idx:]
}

// Unacked returns records with seq greater than the ack cursor, in order.
// It reads the in-memory index, not the file.
func (w *WAL) Unacked() ([]Record, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.file == nil {
		return nil, errWALClosed
	}
	src := w.unackedLocked()
	out := make([]Record, len(src))
	copy(out, src)
	return out, nil
}

func (w *WAL) Acked() uint64 {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.acked
}

// Stats returns a metrics snapshot.
func (w *WAL) Stats() WALStats {
	w.mu.Lock()
	defer w.mu.Unlock()
	return WALStats{
		Records:     len(w.records),
		Unacked:     len(w.unackedLocked()),
		Bytes:       w.size,
		Acked:       w.acked,
		LastSeq:     w.lastSeq,
		Appended:    w.appended,
		SyncBatches: w.syncBatches,
		Compactions: w.compactions,
	}
}

func (w *WAL) Close() error {
	w.mu.Lock()
	if w.closed {
		w.mu.Unlock()
		return nil
	}
	w.closed = true
	w.mu.Unlock()
	close(w.done)
	w.wg.Wait()
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.file != nil {
		err := w.file.Close()
		w.file = nil
		return err
	}
	return nil
}

// Tunnel is one relay transport.
type Tunnel interface {
	Name() string
	Send(ctx context.Context, payload []byte) error
}

// Relay writes to the WAL, then forwards over primary, then secondary.
type Relay struct {
	WAL       *WAL
	Primary   Tunnel
	Secondary Tunnel

	forwarded     atomic.Uint64
	replayed      atomic.Uint64
	forwardErrors atomic.Uint64
	replayErrors  atomic.Uint64
}

var errNoTunnel = errors.New("relay: no tunnel accepted the payload")

func (r *Relay) send(ctx context.Context, payload []byte) (string, error) {
	tunnels := []Tunnel{r.Primary, r.Secondary}
	var lastErr error
	for _, t := range tunnels {
		if t == nil {
			continue
		}
		if err := t.Send(ctx, payload); err == nil {
			return t.Name(), nil
		} else {
			lastErr = err
		}
	}
	if lastErr != nil {
		return "", fmt.Errorf("%w: %v", errNoTunnel, lastErr)
	}
	return "", errNoTunnel
}

// Forward appends the payload to the WAL, then sends it on the first healthy
// tunnel. The record is acked only after a tunnel accepts it.
func (r *Relay) Forward(ctx context.Context, payload []byte) (tunnel string, seq uint64, err error) {
	rec, err := r.WAL.Append(payload)
	if err != nil {
		r.forwardErrors.Add(1)
		return "", 0, err
	}
	name, err := r.send(ctx, rec.Payload)
	if err != nil {
		r.forwardErrors.Add(1)
		return "", rec.Seq, err
	}
	if err := r.WAL.Ack(rec.Seq); err != nil {
		r.forwardErrors.Add(1)
		return name, rec.Seq, err
	}
	r.forwarded.Add(1)
	return name, rec.Seq, nil
}

// Replay resends unacked records in order and stops at the first failure.
func (r *Relay) Replay(ctx context.Context) (int, error) {
	recs, err := r.WAL.Unacked()
	if err != nil {
		r.replayErrors.Add(1)
		return 0, err
	}
	sent := 0
	for _, rec := range recs {
		if _, err := r.send(ctx, rec.Payload); err != nil {
			r.replayErrors.Add(1)
			return sent, err
		}
		if err := r.WAL.Ack(rec.Seq); err != nil {
			r.replayErrors.Add(1)
			return sent, err
		}
		r.replayed.Add(1)
		sent++
	}
	return sent, nil
}

// MetricsText renders relay and WAL counters in Prometheus text format.
func (r *Relay) MetricsText() string {
	s := r.WAL.Stats()
	var b strings.Builder
	writeMetric := func(name string, value uint64) {
		fmt.Fprintf(&b, "%s %d\n", name, value)
	}
	writeMetric("camelot_hermes_wal_records", uint64(s.Records))
	writeMetric("camelot_hermes_wal_unacked", uint64(s.Unacked))
	writeMetric("camelot_hermes_wal_bytes", uint64(s.Bytes))
	writeMetric("camelot_hermes_wal_acked_seq", s.Acked)
	writeMetric("camelot_hermes_wal_appended_total", s.Appended)
	writeMetric("camelot_hermes_wal_sync_batches_total", s.SyncBatches)
	writeMetric("camelot_hermes_wal_compactions_total", s.Compactions)
	writeMetric("camelot_hermes_forwarded_total", r.forwarded.Load())
	writeMetric("camelot_hermes_replayed_total", r.replayed.Load())
	writeMetric("camelot_hermes_forward_errors_total", r.forwardErrors.Load())
	writeMetric("camelot_hermes_replay_errors_total", r.replayErrors.Load())
	return b.String()
}

// MetricsHandler serves /metrics for one relay.
func MetricsHandler(relay *Relay) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/metrics", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
		_, _ = w.Write([]byte(relay.MetricsText()))
	})
	return mux
}

// TCPTunnel sends length-prefixed payloads to one TCP endpoint.
type TCPTunnel struct {
	TunnelName string
	Addr       string
	Timeout    time.Duration
}

func (t TCPTunnel) Name() string { return t.TunnelName }

func (t TCPTunnel) Send(ctx context.Context, payload []byte) error {
	timeout := t.Timeout
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	d := net.Dialer{Timeout: timeout}
	conn, err := d.DialContext(ctx, "tcp", t.Addr)
	if err != nil {
		return err
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(timeout))
	msg := struct {
		Tunnel  string `json:"tunnel"`
		Payload []byte `json:"payload"`
	}{Tunnel: t.TunnelName, Payload: payload}
	if err := json.NewEncoder(conn).Encode(msg); err != nil {
		return err
	}
	return nil
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func envInt64(key string, def int64) int64 {
	if v := os.Getenv(key); v != "" {
		if n, err := strconv.ParseInt(v, 10, 64); err == nil && n > 0 {
			return n
		}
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

func main() {
	walPath := flag.String("wal", envOr("CAMELOT_HERMES_WAL", "/var/lib/camelot/hermes/relay.wal"), "WAL file path")
	primaryAddr := flag.String("primary", envOr("CAMELOT_HERMES_PRIMARY", "127.0.0.1:8443"), "primary tunnel TCP address")
	secondaryAddr := flag.String("secondary", envOr("CAMELOT_HERMES_SECONDARY", "127.0.0.1:8444"), "secondary tunnel TCP address")
	listen := flag.String("listen", envOr("CAMELOT_HERMES_LISTEN", ":4434"), "local ingress TCP address")
	metricsAddr := flag.String("metrics", envOr("CAMELOT_HERMES_METRICS_ADDR", ""), "optional metrics listen address (empty disables)")
	verifyPath := flag.String("verify-wal", "", "verify the hash chain of a WAL file and exit")
	flag.Parse()

	if *verifyPath != "" {
		if err := VerifyWAL(*verifyPath); err != nil {
			log.Fatalf("hermes-prime: %v", err)
		}
		log.Printf("hermes-prime: WAL OK %s", *verifyPath)
		return
	}

	wal, err := OpenWALWithOptions(*walPath, WALOptions{
		MaxBytes:  envInt64("CAMELOT_HERMES_WAL_MAX_BYTES", DefaultMaxWALBytes),
		BatchSize: envInt("CAMELOT_HERMES_WAL_BATCH", DefaultBatchSize),
	})
	if err != nil {
		log.Fatalf("hermes-prime: open WAL: %v", err)
	}
	defer wal.Close()

	relay := &Relay{
		WAL:       wal,
		Primary:   TCPTunnel{TunnelName: "tailscale0-primary", Addr: *primaryAddr},
		Secondary: TCPTunnel{TunnelName: "warp-socks5h-secondary", Addr: *secondaryAddr},
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	var metricsSrv *http.Server
	if *metricsAddr != "" {
		metricsSrv = &http.Server{
			Addr:              *metricsAddr,
			Handler:           MetricsHandler(relay),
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
				log.Printf("hermes-prime: metrics: %v", err)
			}
		}()
		log.Printf("hermes-prime metrics on %s/metrics", *metricsAddr)
	}

	// Replay unacked records at boot, then every 30 seconds in the background.
	go func() {
		t := time.NewTicker(30 * time.Second)
		defer t.Stop()
		for {
			if n, err := relay.Replay(ctx); err != nil {
				log.Printf("hermes-prime: replay pending=%d err=%v", n, err)
			}
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
		}
	}()

	ln, err := net.Listen("tcp", *listen)
	if err != nil {
		log.Fatalf("hermes-prime: listen: %v", err)
	}
	go func() {
		<-ctx.Done()
		_ = ln.Close()
	}()
	log.Printf("hermes-prime listening on %s (wal %s)", *listen, *walPath)

	for {
		conn, err := ln.Accept()
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			log.Printf("hermes-prime: accept: %v", err)
			continue
		}
		go handleConn(ctx, relay, conn)
	}
}

func handleConn(ctx context.Context, relay *Relay, conn net.Conn) {
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(15 * time.Second))
	sc := bufio.NewScanner(conn)
	sc.Buffer(make([]byte, 4096), 256*1024)
	for sc.Scan() {
		payload := append([]byte(nil), sc.Bytes()...)
		if len(payload) == 0 {
			continue
		}
		name, seq, err := relay.Forward(ctx, payload)
		if err != nil {
			fmt.Fprintf(conn, "ERR %d %v\n", seq, err)
			continue
		}
		fmt.Fprintf(conn, "OK %s %d\n", name, seq)
	}
}
