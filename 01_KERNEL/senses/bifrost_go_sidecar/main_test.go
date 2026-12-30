// SPDX-License-Identifier: MIT

package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestExtractTokenFromHeadersPriority(t *testing.T) {
	headers := http.Header{}
	headers.Set("x-bifrost-token", "legacy")
	headers.Set("x-camelot-token", "camelot")
	headers.Set("Authorization", "Bearer authz")

	got := extractTokenFromHeaders(headers)
	if got != "authz" {
		t.Fatalf("expected authz token, got %q", got)
	}
}

func TestApplyAuthHeadersSetsCanonicalHeaders(t *testing.T) {
	req, err := http.NewRequest(http.MethodGet, "http://localhost", nil)
	if err != nil {
		t.Fatalf("request build failed: %v", err)
	}
	applyAuthHeaders(req, "abc123")

	if got := req.Header.Get("Authorization"); got != "Bearer abc123" {
		t.Fatalf("unexpected authorization header %q", got)
	}
	if got := req.Header.Get("x-camelot-token"); got != "abc123" {
		t.Fatalf("unexpected x-camelot-token header %q", got)
	}
}

func TestLoadConfigFallbackFlagDefaultsFalse(t *testing.T) {
	key := "BIFROST_SIDECAR_ALLOW_ENV_TOKEN_FALLBACK"
	_ = os.Unsetenv(key)
	cfg := loadConfig()
	if cfg.AllowEnvTokenFallback {
		t.Fatalf("expected env token fallback to default false")
	}

	if err := os.Setenv(key, "true"); err != nil {
		t.Fatalf("setenv failed: %v", err)
	}
	defer os.Unsetenv(key)
	cfg = loadConfig()
	if !cfg.AllowEnvTokenFallback {
		t.Fatalf("expected env token fallback true when configured")
	}
}

func TestLoadToonEvidence(t *testing.T) {
	path := writeTempToonEvidence(t)

	evidence, err := loadToonEvidence(path)
	if err != nil {
		t.Fatalf("loadToonEvidence failed: %v", err)
	}
	if evidence == nil {
		t.Fatalf("expected evidence")
	}
	if evidence.SHA256 != "abc123" {
		t.Fatalf("unexpected sha %q", evidence.SHA256)
	}
}

func TestProxyRequestForwardsToonEnvelopeHeaders(t *testing.T) {
	evidencePath := writeTempToonEvidence(t)
	var captured http.Header
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		captured = r.Header.Clone()
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer upstream.Close()

	cfg := config{
		UpstreamURL:      upstream.URL,
		RequestTimeout:   time.Second,
		ToonEvidencePath: evidencePath,
	}
	client := &http.Client{Timeout: cfg.RequestTimeout}
	req := httptest.NewRequest(http.MethodPost, "/v1/agent/dispatch", strings.NewReader(`{"intent":"status"}`))
	req.Header.Set("Authorization", "Bearer inbound")
	rec := httptest.NewRecorder()

	proxyRequest(rec, req, client, cfg, "/agent/dispatch")

	if rec.Code != http.StatusOK {
		t.Fatalf("unexpected status %d: %s", rec.Code, rec.Body.String())
	}
	if got := captured.Get("x-camelot-toon-sha256"); got != "abc123" {
		t.Fatalf("unexpected toon sha header %q", got)
	}
	if got := captured.Get("x-camelot-toon-reduction-pct"); got != "58.25" {
		t.Fatalf("unexpected toon reduction header %q", got)
	}
	if got := captured.Get("x-camelot-toon-evidence"); got != "confirmed" {
		t.Fatalf("unexpected toon evidence header %q", got)
	}
}

func writeTempToonEvidence(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "camelot.toon.evidence.json")
	payload := toonEvidence{
		Status:        "COMPILED",
		Spec:          "v3.2",
		EvidenceClass: "confirmed",
		BytesToon:     1121,
		ReductionPct:  58.25,
		SHA256:        "abc123",
	}
	data, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("marshal evidence failed: %v", err)
	}
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatalf("write evidence failed: %v", err)
	}
	return path
}

func TestLoadToonEvidenceCachesByModTimeAndRefreshesOnUpdate(t *testing.T) {
	path := writeTempToonEvidence(t)
	first, err := loadToonEvidence(path)
	if err != nil || first == nil {
		t.Fatalf("first load failed: %v", err)
	}
	second, err := loadToonEvidence(path)
	if err != nil || second != first {
		t.Fatalf("expected cached pointer reuse on unchanged file")
	}

	// Update file with a new size & modtime to verify cache invalidation.
	updated := toonEvidence{
		Status:        "COMPILED",
		Spec:          "v3.3",
		EvidenceClass: "confirmed",
		BytesToon:     2048,
		ReductionPct:  61.5,
		SHA256:        "def456-updated",
	}
	data, err := json.Marshal(updated)
	if err != nil {
		t.Fatalf("marshal updated evidence failed: %v", err)
	}
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatalf("write updated evidence failed: %v", err)
	}
	future := time.Now().Add(2 * time.Second)
	_ = os.Chtimes(path, future, future)

	third, err := loadToonEvidence(path)
	if err != nil || third == nil {
		t.Fatalf("third load failed: %v", err)
	}
	if third.SHA256 != "def456-updated" {
		t.Fatalf("expected updated sha, got %q", third.SHA256)
	}
}

func TestProxyRequestRejectsOversizedBodyWith413(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	cfg := config{
		UpstreamURL:    upstream.URL,
		RequestTimeout: time.Second,
	}
	client := &http.Client{Timeout: cfg.RequestTimeout}
	oversized := strings.Repeat("a", int(maxProxyBodyBytes)+128)
	req := httptest.NewRequest(http.MethodPost, "/v1/agent/dispatch", strings.NewReader(oversized))
	req.Header.Set("Authorization", "Bearer inbound")
	rec := httptest.NewRecorder()

	proxyRequest(rec, req, client, cfg, "/agent/dispatch")

	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 RequestEntityTooLarge, got %d: %s", rec.Code, rec.Body.String())
	}
}

func TestCloudBrainResolverHotReload(t *testing.T) {
	root := t.TempDir()
	tissueDir := filepath.Join(root, "03_VAULT", "runtime_state", "open_notebook")
	if err := os.MkdirAll(tissueDir, 0o755); err != nil {
		t.Fatalf("mkdir failed: %v", err)
	}

	resolver := NewCloudBrainResolver(root)
	if binding := resolver.Resolve("GEOMETRA_OMEGA"); !binding.FallbackToWorldTree {
		t.Fatalf("expected fallback before tissue exists")
	}

	tissuePath := filepath.Join(tissueDir, "geometra_omega_tissue.json")
	tissue := `[{"knight_id":"GEOMETRA_OMEGA","cloudbrain_uuid":"61e7e60b-af76-48ab-a8cf-72ccac4cc0ac"}]`
	if err := os.WriteFile(tissuePath, []byte(tissue), 0o600); err != nil {
		t.Fatalf("write tissue failed: %v", err)
	}

	count := resolver.Reload()
	if count == 0 {
		t.Fatalf("expected non-zero bindings after reload")
	}
	binding := resolver.Resolve("GEOMETRA_OMEGA")
	if binding.FallbackToWorldTree {
		t.Fatalf("expected live binding after reload, got fallback")
	}
	if binding.CloudBrainUUID != "61e7e60b-af76-48ab-a8cf-72ccac4cc0ac" {
		t.Fatalf("unexpected uuid %q", binding.CloudBrainUUID)
	}
}
