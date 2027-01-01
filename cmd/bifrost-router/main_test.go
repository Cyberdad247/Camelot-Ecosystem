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

func TestVerifyLocalAndGoldenMissionAudit(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	h, leases := testRouter(t, now)

	// 1. /verify_local returns 200 with ADR-0003 metadata
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/verify_local", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"ADR-0003"`) {
		t.Fatalf("verify_local failed: %d %s", rec.Code, rec.Body.String())
	}

	// 2. Unauthenticated Golden Mission request rejected by Gate 1
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/v1/mission/golden/audit", nil))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 without lease, got %d", rec.Code)
	}

	// 3. Valid leased request succeeds with receipt_hash
	tok := issue(t, leases, now, "SIR_HELIOS", "mission:read_only")
	makeReq := func(idem string) *http.Request {
		req := httptest.NewRequest(http.MethodPost, "/v1/mission/golden/audit", nil)
		req.Header.Set("X-Camelot-Knight", "SIR_HELIOS")
		req.Header.Set("X-Camelot-Capability", "mission:read_only")
		req.Header.Set("X-Camelot-Lease", tok)
		req.Header.Set("X-Camelot-Risk", "10")
		if idem != "" {
			req.Header.Set("X-Idempotency-Key", idem)
		}
		return req
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, makeReq("gm-001"))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"VERIFIED_RECEIPT"`) {
		t.Fatalf("golden audit failed: %d %s", rec.Code, rec.Body.String())
	}

	// 4. Replay with same X-Idempotency-Key rejected with 409 Conflict
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, makeReq("gm-001"))
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), `"REPLAY_REJECTED"`) {
		t.Fatalf("expected 409 replay rejection, got %d %s", rec.Code, rec.Body.String())
	}
}
