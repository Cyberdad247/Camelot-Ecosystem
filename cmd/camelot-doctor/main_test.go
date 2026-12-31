// SPDX-License-Identifier: MIT
package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestCheckFiles(t *testing.T) {
	root := t.TempDir()
	// Empty root: every required file is reported missing.
	for _, r := range CheckFiles(root) {
		if r.OK {
			t.Fatalf("expected missing in empty root: %+v", r)
		}
	}
	// Create all required files: every check passes.
	for _, rel := range RequiredFiles {
		p := filepath.Join(root, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatalf("mkdir: %v", err)
		}
		if err := os.WriteFile(p, []byte("x"), 0o640); err != nil {
			t.Fatalf("write: %v", err)
		}
	}
	for _, r := range CheckFiles(root) {
		if !r.OK {
			t.Fatalf("expected present: %+v", r)
		}
	}
}

func TestCheckHealth(t *testing.T) {
	okSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer okSrv.Close()
	badSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer badSrv.Close()

	ctx := context.Background()
	client := &http.Client{Timeout: 2 * time.Second}
	results := CheckHealth(ctx, client, []string{okSrv.URL, badSrv.URL, "http://127.0.0.1:1"})
	if len(results) != 3 {
		t.Fatalf("results: %d", len(results))
	}
	if !results[0].OK {
		t.Fatalf("healthy server: %+v", results[0])
	}
	if results[1].OK {
		t.Fatalf("503 server must fail: %+v", results[1])
	}
	if results[2].OK {
		t.Fatalf("unreachable URL must fail: %+v", results[2])
	}
}
