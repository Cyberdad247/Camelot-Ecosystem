// SPDX-License-Identifier: MIT
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

type fakeTunnel struct {
	name string
	fail bool
	sent [][]byte
}

func (f *fakeTunnel) Name() string { return f.name }
func (f *fakeTunnel) Send(ctx context.Context, payload []byte) error {
	if f.fail {
		return errors.New("tunnel down")
	}
	f.sent = append(f.sent, append([]byte(nil), payload...))
	return nil
}

func newTestRelay(t *testing.T, primary, secondary *fakeTunnel) (*Relay, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "relay.wal")
	w, err := OpenWAL(path)
	if err != nil {
		t.Fatalf("open wal: %v", err)
	}
	t.Cleanup(func() { _ = w.Close() })
	var p, s Tunnel
	if primary != nil {
		p = primary
	}
	if secondary != nil {
		s = secondary
	}
	return &Relay{WAL: w, Primary: p, Secondary: s}, path
}

func TestForwardPrimaryAndFallback(t *testing.T) {
	ctx := context.Background()
	primary := &fakeTunnel{name: "primary"}
	secondary := &fakeTunnel{name: "secondary"}
	r, path := newTestRelay(t, primary, secondary)

	name, seq, err := r.Forward(ctx, []byte("frame-1"))
	if err != nil || name != "primary" || seq != 1 {
		t.Fatalf("primary forward: name=%s seq=%d err=%v", name, seq, err)
	}
	if err := VerifyWAL(path); err != nil {
		t.Fatalf("wal verify: %v", err)
	}
	if r.WAL.Acked() != 1 {
		t.Fatalf("acked=%d", r.WAL.Acked())
	}

	primary.fail = true
	name, seq, err = r.Forward(ctx, []byte("frame-2"))
	if err != nil || name != "secondary" || seq != 2 {
		t.Fatalf("fallback forward: name=%s seq=%d err=%v", name, seq, err)
	}
	if len(secondary.sent) != 1 || string(secondary.sent[0]) != "frame-2" {
		t.Fatalf("secondary sent: %q", secondary.sent)
	}
}

func TestBothTunnelsDownKeepsRecordForReplay(t *testing.T) {
	ctx := context.Background()
	primary := &fakeTunnel{name: "primary", fail: true}
	secondary := &fakeTunnel{name: "secondary", fail: true}
	r, _ := newTestRelay(t, primary, secondary)

	if _, _, err := r.Forward(ctx, []byte("hold-me")); err == nil {
		t.Fatal("expected relay error when both tunnels are down")
	}
	if r.WAL.Acked() != 0 {
		t.Fatalf("record must stay unacked, acked=%d", r.WAL.Acked())
	}
	unacked, err := r.WAL.Unacked()
	if err != nil || len(unacked) != 1 || string(unacked[0].Payload) != "hold-me" {
		t.Fatalf("unacked: %v err=%v", unacked, err)
	}

	secondary.fail = false
	n, err := r.Replay(ctx)
	if err != nil || n != 1 {
		t.Fatalf("replay n=%d err=%v", n, err)
	}
	if len(secondary.sent) != 1 || string(secondary.sent[0]) != "hold-me" {
		t.Fatalf("replayed payload: %q", secondary.sent)
	}
	if r.WAL.Acked() != 1 {
		t.Fatalf("acked after replay=%d", r.WAL.Acked())
	}
}

func TestWALTamperDetected(t *testing.T) {
	ctx := context.Background()
	r, path := newTestRelay(t, &fakeTunnel{name: "primary"}, &fakeTunnel{name: "secondary"})
	if _, _, err := r.Forward(ctx, []byte("original")); err != nil {
		t.Fatalf("forward: %v", err)
	}
	if _, _, err := r.Forward(ctx, []byte("second")); err != nil {
		t.Fatalf("forward: %v", err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read wal: %v", err)
	}
	tampered := strings.Replace(string(data), "b3JpZ2luYWw", "dGFtcGVyZWQ", 1)
	if tampered == string(data) {
		t.Fatal("test setup: payload replacement did not change the file")
	}
	if err := os.WriteFile(path, []byte(tampered), 0o640); err != nil {
		t.Fatalf("write wal: %v", err)
	}
	if err := VerifyWAL(path); err == nil {
		t.Fatal("tampered WAL passed verification")
	}
}

func TestAckPersistsAcrossReopen(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "relay.wal")
	w1, err := OpenWAL(path)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	r1 := &Relay{WAL: w1, Primary: &fakeTunnel{name: "p"}}
	if _, _, err := r1.Forward(ctx, []byte("one")); err != nil {
		t.Fatalf("forward: %v", err)
	}
	_ = w1.Close()

	w2, err := OpenWAL(path)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer w2.Close()
	if w2.Acked() != 1 {
		t.Fatalf("acked after reopen=%d", w2.Acked())
	}
	unacked, err := w2.Unacked()
	if err != nil || len(unacked) != 0 {
		t.Fatalf("expected no unacked, got %v err=%v", unacked, err)
	}
}

func TestTCPTunnelDelivers(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	defer ln.Close()

	type got struct {
		Tunnel  string `json:"tunnel"`
		Payload []byte `json:"payload"`
	}
	ch := make(chan got, 1)
	go func() {
		conn, err := ln.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		var g got
		if err := json.NewDecoder(conn).Decode(&g); err == nil {
			ch <- g
		}
	}()

	tun := TCPTunnel{TunnelName: "tcp-test", Addr: ln.Addr().String(), Timeout: 2 * time.Second}
	if err := tun.Send(context.Background(), []byte("hello")); err != nil {
		t.Fatalf("send: %v", err)
	}
	select {
	case g := <-ch:
		if g.Tunnel != "tcp-test" || string(g.Payload) != "hello" {
			t.Fatalf("got %+v", g)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("tunnel message not received")
	}
}

func TestWALGroupCommitConcurrentAppends(t *testing.T) {
	path := filepath.Join(t.TempDir(), "relay.wal")
	w, err := OpenWALWithOptions(path, WALOptions{BatchSize: 16})
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	const n = 64
	var wg sync.WaitGroup
	errs := make(chan error, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			if _, err := w.Append([]byte(fmt.Sprintf("payload-%d", i))); err != nil {
				errs <- err
			}
		}(i)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatalf("append: %v", err)
	}
	if err := w.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}
	if err := VerifyWAL(path); err != nil {
		t.Fatalf("verify after concurrent appends: %v", err)
	}
	recs, err := ReadRecords(path)
	if err != nil || len(recs) != n {
		t.Fatalf("records=%d err=%v", len(recs), err)
	}
	st := w.Stats()
	if st.SyncBatches == 0 || st.SyncBatches >= n {
		t.Fatalf("expected batching to share fsyncs, batches=%d appends=%d", st.SyncBatches, n)
	}
}

func TestWALCompactionKeepsOnlyUnacked(t *testing.T) {
	path := filepath.Join(t.TempDir(), "relay.wal")
	w, err := OpenWALWithOptions(path, WALOptions{MaxBytes: 1, BatchSize: 4})
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer w.Close()
	r1, err := w.Append([]byte("keep-one"))
	if err != nil || r1.Seq != 1 {
		t.Fatalf("append a: %+v err=%v", r1, err)
	}
	r2, err := w.Append([]byte("keep-two"))
	if err != nil || r2.Seq != 2 {
		t.Fatalf("append b: %+v err=%v", r2, err)
	}
	// Ack only the first record: compaction keeps the second as new seq 1.
	if err := w.Ack(1); err != nil {
		t.Fatalf("ack: %v", err)
	}
	if err := VerifyWAL(path); err != nil {
		t.Fatalf("verify after compaction: %v", err)
	}
	unacked, err := w.Unacked()
	if err != nil || len(unacked) != 1 || string(unacked[0].Payload) != "keep-two" || unacked[0].Seq != 1 {
		t.Fatalf("unacked after compaction: %+v err=%v", unacked, err)
	}
	if got := w.Acked(); got != 0 {
		t.Fatalf("ack cursor must reset to 0 after compaction, got %d", got)
	}
	st := w.Stats()
	if st.Compactions != 1 || st.Records != 1 {
		t.Fatalf("stats after compaction: %+v", st)
	}
	// Acking the renumbered record empties the WAL and compacts to zero lines.
	if err := w.Ack(1); err != nil {
		t.Fatalf("ack 2: %v", err)
	}
	unacked, err = w.Unacked()
	if err != nil || len(unacked) != 0 {
		t.Fatalf("unacked after final ack: %v err=%v", unacked, err)
	}
	if err := VerifyWAL(path); err != nil {
		t.Fatalf("verify empty: %v", err)
	}
	// New appends keep working after compaction.
	r3, err := w.Append([]byte("after-compact"))
	if err != nil || r3.Seq != 1 {
		t.Fatalf("append after compact: %+v err=%v", r3, err)
	}
}

func TestRelayMetricsAndClosedAppend(t *testing.T) {
	ctx := context.Background()
	r, _ := newTestRelay(t, &fakeTunnel{name: "primary"}, &fakeTunnel{name: "secondary"})
	if _, _, err := r.Forward(ctx, []byte("one")); err != nil {
		t.Fatalf("forward: %v", err)
	}
	text := r.MetricsText()
	for _, want := range []string{
		"camelot_hermes_forwarded_total 1",
		"camelot_hermes_replayed_total 0",
		"camelot_hermes_wal_appended_total 1",
		"camelot_hermes_wal_unacked 0",
	} {
		if !strings.Contains(text, want) {
			t.Fatalf("metrics text missing %q:\n%s", want, text)
		}
	}
	_ = r.WAL.Close()
	if _, err := r.WAL.Append([]byte("late")); err == nil {
		t.Fatal("append after close must fail")
	}
}
