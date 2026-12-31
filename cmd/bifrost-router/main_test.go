// SPDX-License-Identifier: MIT
package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"camelot/kernel/bifrost"
	"camelot/kernel/sentinel"
)

func testRouter(t *testing.T, now time.Time) (http.Handler, *sentinel.LeaseValidator) {
	t.Helper()
	leases := sentinel.NewLeaseValidator([]byte("router-test-key"))
	leases.SetClock(func() time.Time { return now })
	gate := bifrost.NewGate(leases, sentinel.NewAgentArmor("operator-secret"))
	return NewHandler(gate), leases
}

func issue(t *testing.T, v *sentinel.LeaseValidator, now time.Time, knight string, caps ...string) string {
	t.Helper()
	tok, err := v.Issue(sentinel.Lease{
		ID:           knight + "-lease",
		KnightID:     knight,
		Capabilities: caps,
		IssuedAt:     now.Unix(),
		ExpiresAt:    now.Add(time.Minute).Unix(),
	})
	if err != nil {
		t.Fatalf("issue: %v", err)
	}
	return tok
}

func TestHealthRoute(t *testing.T) {
	h, _ := testRouter(t, time.Unix(1_800_000_000, 0))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("health status %d", rec.Code)
	}
	var body map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("health json: %v", err)
	}
	if body["status"] != "ok" || body["service"] != serviceName {
		t.Fatalf("health body: %v", body)
	}
}

func TestFFIRouteRequiresLease(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	h, leases := testRouter(t, now)

	req := httptest.NewRequest(http.MethodPost, "/ffi/echo", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("missing lease status %d", rec.Code)
	}

	tok := issue(t, leases, now, "SIR_HEIMDALL", "bifrost:route")
	req = httptest.NewRequest(http.MethodPost, "/ffi/echo", nil)
	req.Header.Set("X-Camelot-Knight", "SIR_HEIMDALL")
	req.Header.Set("X-Camelot-Capability", "bifrost:route")
	req.Header.Set("X-Camelot-Lease", tok)
	req.Header.Set("X-Camelot-Risk", "10")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("allowed status %d: %s", rec.Code, rec.Body.String())
	}

	if err := leases.Revoke("SIR_HEIMDALL-lease"); err != nil {
		t.Fatalf("revoke: %v", err)
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("revoked status %d", rec.Code)
	}
}

func TestMetricsRoute(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	h, _ := testRouter(t, now)
	_ = httptest.NewRecorder()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("metrics status %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "camelot_bifrost_requests_total") {
		t.Fatalf("metrics body: %q", rec.Body.String())
	}

	// A missing lease on /ffi/echo is counted.
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/ffi/echo", nil))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("missing lease status %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	if !strings.Contains(rec.Body.String(), `{code="EXCALIBUR_403_MISSING_LEASE"} 1`) {
		t.Fatalf("metrics after 403: %q", rec.Body.String())
	}
}
