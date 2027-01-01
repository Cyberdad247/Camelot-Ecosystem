// SPDX-License-Identifier: MIT
package main

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestFlushSendsAndClears(t *testing.T) {
	var gotAuth, gotBody string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		b, _ := io.ReadAll(r.Body)
		gotBody = string(b)
		w.WriteHeader(http.StatusAccepted)
	}))
	defer srv.Close()

	sp := NewSpool(filepath.Join(t.TempDir(), "spool.ndjson"))
	if err := sp.Append([]byte(`{"kind":"heartbeat","seq":1}`)); err != nil {
		t.Fatalf("append: %v", err)
	}
	if err := sp.Append([]byte(`{"kind":"frame","seq":2}`)); err != nil {
		t.Fatalf("append: %v", err)
	}
	u, err := NewUplink(sp, srv.URL, "hub-token-123")
	if err != nil {
		t.Fatalf("new uplink: %v", err)
	}
	n, err := u.Flush(context.Background())
	if err != nil || n != 2 {
		t.Fatalf("flush n=%d err=%v", n, err)
	}
	if gotAuth != "Bearer hub-token-123" {
		t.Fatalf("auth header: %q", gotAuth)
	}
	if !strings.Contains(gotBody, `"seq":1`) || !strings.Contains(gotBody, `"seq":2`) {
		t.Fatalf("body: %q", gotBody)
	}
	left, err := sp.ReadAll()
	if err != nil || len(left) != 0 {
		t.Fatalf("spool not cleared: %v err=%v", left, err)
	}
}

func TestFailedFlushKeepsSpoolAndRetries(t *testing.T) {
	fail := true
	var batches int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		batches++
		if fail {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	sp := NewSpool(filepath.Join(t.TempDir(), "spool.ndjson"))
	if err := sp.Append([]byte("event-a")); err != nil {
		t.Fatalf("append: %v", err)
	}
	if err := sp.Append([]byte("event-b")); err != nil {
		t.Fatalf("append: %v", err)
	}
	u, _ := NewUplink(sp, srv.URL, "tok")
	if n, err := u.Flush(context.Background()); err == nil || n != 0 {
		t.Fatalf("expected failure, n=%d err=%v", n, err)
	}
	left, _ := sp.ReadAll()
	if len(left) != 2 {
		t.Fatalf("spool must keep 2 events, got %d", len(left))
	}

	fail = false
	if n, err := u.Flush(context.Background()); err != nil || n != 2 {
		t.Fatalf("retry n=%d err=%v", n, err)
	}
	if left, _ := sp.ReadAll(); len(left) != 0 {
		t.Fatalf("spool after retry: %d", len(left))
	}
	if batches != 2 {
		t.Fatalf("expected 2 requests, got %d", batches)
	}
}

func TestUplinkRequiresConfig(t *testing.T) {
	sp := NewSpool(filepath.Join(t.TempDir(), "s.ndjson"))
	if _, err := NewUplink(sp, "", "tok"); err == nil {
		t.Fatal("missing url must fail")
	}
	if _, err := NewUplink(sp, "http://hub", ""); err == nil {
		t.Fatal("missing token must fail")
	}
}

func TestSpoolIsBoundedAndDropsOldest(t *testing.T) {
	sp := NewSpoolWithLimit(filepath.Join(t.TempDir(), "s.ndjson"), 40)
	for i := 0; i < 10; i++ {
		if err := sp.Append([]byte("event-" + string(rune('a'+i)))); err != nil {
			t.Fatalf("append %d: %v", i, err)
		}
	}
	info, err := os.Stat(sp.path)
	if err != nil {
		t.Fatalf("stat: %v", err)
	}
	if info.Size() > 40 {
		t.Fatalf("spool size %d over cap 40", info.Size())
	}
	events, err := sp.ReadAll()
	if err != nil || len(events) == 0 {
		t.Fatalf("read: %v err=%v", events, err)
	}
	last := string(events[len(events)-1])
	if last != "event-j" {
		t.Fatalf("newest event must be kept, got %q", last)
	}
	if sp.Dropped() == 0 {
		t.Fatal("expected dropped counter > 0")
	}
	if len(events) >= 10 {
		t.Fatalf("expected oldest events dropped, kept %d", len(events))
	}
}

func TestUplinkGzipBatch(t *testing.T) {
	var gotEncoding string
	var body []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotEncoding = r.Header.Get("Content-Encoding")
		zr, err := gzip.NewReader(r.Body)
		if err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		body, _ = io.ReadAll(zr)
		_ = zr.Close()
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	sp := NewSpool(filepath.Join(t.TempDir(), "s.ndjson"))
	_ = sp.Append([]byte(`{"kind":"frame","seq":7}`))
	u, _ := NewUplink(sp, srv.URL, "tok")
	u.Gzip = true
	n, err := u.Flush(context.Background())
	if err != nil || n != 1 {
		t.Fatalf("flush n=%d err=%v", n, err)
	}
	if gotEncoding != "gzip" {
		t.Fatalf("Content-Encoding: %q", gotEncoding)
	}
	if !strings.Contains(string(body), `"seq":7`) {
		t.Fatalf("gunzipped body: %q", body)
	}
	if left, _ := sp.ReadAll(); len(left) != 0 {
		t.Fatalf("spool after gzip flush: %d", len(left))
	}
}

func TestHealthHandler(t *testing.T) {
	sp := NewSpool(filepath.Join(t.TempDir(), "spool.ndjson"))
	if err := sp.Append([]byte(`{"kind":"heartbeat"}`)); err != nil {
		t.Fatalf("append: %v", err)
	}
	rec := httptest.NewRecorder()
	HealthHandler(sp).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("health code: %d", rec.Code)
	}
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("health json: %v", err)
	}
	if body["node_id"] != "s26-uplink" || body["secretsSerialized"] != false {
		t.Fatalf("health fields: %+v", body)
	}
	if body["pending"] != float64(1) {
		t.Fatalf("pending: %+v", body["pending"])
	}
}

func TestBackoffDelay(t *testing.T) {
	base := 10 * time.Second
	max := 2 * time.Minute
	if got := backoffDelay(base, max, 1, func() float64 { return 0.5 }); got < base*99/100 || got > base*101/100 {
		t.Fatalf("attempt 1 should be ~%s, got %s", base, got)
	}
	d2 := backoffDelay(base, max, 2, func() float64 { return 0.5 })
	if d2 < 16*time.Second || d2 > 24*time.Second {
		t.Fatalf("attempt 2 should be ~20s with jitter, got %s", d2)
	}
	for _, f := range []int{5, 10, 50} {
		d := backoffDelay(base, max, f, func() float64 { return 0.999 })
		if d > max || d < 0 {
			t.Fatalf("failure %d: %s out of bounds", f, d)
		}
	}
	// Total jitter bounds at both extremes.
	lo := backoffDelay(base, max, 1, func() float64 { return 0 })
	hi := backoffDelay(base, max, 1, func() float64 { return 0.999999 })
	if lo < 8*time.Second || hi > 12*time.Second {
		t.Fatalf("jitter bounds: lo=%s hi=%s", lo, hi)
	}
}
