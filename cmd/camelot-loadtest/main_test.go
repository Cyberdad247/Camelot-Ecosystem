// SPDX-License-Identifier: MIT
package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestPercentile(t *testing.T) {
	d := []time.Duration{1, 2, 3, 4, 5}
	if got := percentile(d, 0); got != 1 {
		t.Fatalf("p0: %v", got)
	}
	if got := percentile(d, 0.5); got != 3 {
		t.Fatalf("p50: %v", got)
	}
	if got := percentile(d, 1); got != 5 {
		t.Fatalf("p100: %v", got)
	}
	if got := percentile(nil, 0.5); got != 0 {
		t.Fatalf("empty: %v", got)
	}
}

func TestRunHTTPShort(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	res := runHTTP(ctx, srv.Client(), http.MethodGet, srv.URL, []string{"X-Test: 1"}, 4)
	if res.total == 0 || res.errors != 0 {
		t.Fatalf("result total=%d errors=%d", res.total, res.errors)
	}
	if res.statuses[http.StatusOK] != res.total {
		t.Fatalf("status counts: %v", res.statuses)
	}
}
