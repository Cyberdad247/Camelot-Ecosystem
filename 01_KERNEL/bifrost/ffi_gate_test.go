// SPDX-License-Identifier: MIT
package bifrost

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"camelot/kernel/sentinel"
)

const testKey = "bifrost-test-key"

func newTestGate(t *testing.T, now time.Time) (*Gate, *sentinel.LeaseValidator) {
	t.Helper()
	leases := sentinel.NewLeaseValidator([]byte(testKey))
	leases.SetClock(func() time.Time { return now })
	return NewGate(leases, sentinel.NewAgentArmor("operator-secret")), leases
}

func issueLease(t *testing.T, v *sentinel.LeaseValidator, now time.Time, knight string, caps ...string) string {
	t.Helper()
	tok, err := v.Issue(sentinel.Lease{
		ID:           knight + "-lease",
		KnightID:     knight,
		Capabilities: caps,
		IssuedAt:     now.Unix(),
		ExpiresAt:    now.Add(time.Minute).Unix(),
	})
	if err != nil {
		t.Fatalf("issue lease: %v", err)
	}
	return tok
}

func TestAuthorizeHappyPath(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	gate, leases := newTestGate(t, now)
	tok := issueLease(t, leases, now, "SIR_HEIMDALL", "bifrost:route")

	resp := gate.Authorize(Request{
		KnightID:   "SIR_HEIMDALL",
		Capability: "bifrost:route",
		LeaseToken: tok,
		Args:       []string{"status"},
		Risk:       10,
	})
	if resp.Status != http.StatusOK || resp.Code != CodeOK {
		t.Fatalf("want 200 ok, got %+v", resp)
	}
}

func TestAuthorizeLeaseFailures(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	gate, leases := newTestGate(t, now)
	tok := issueLease(t, leases, now, "SIR_HEIMDALL", "bifrost:route")

	resp := gate.Authorize(Request{KnightID: "SIR_HEIMDALL", Capability: "bifrost:route"})
	if resp.Status != http.StatusForbidden || resp.Code != CodeMissingLease {
		t.Fatalf("missing lease: %+v", resp)
	}
	resp = gate.Authorize(Request{KnightID: "SIR_HEIMDALL", Capability: "bifrost:route", LeaseToken: tok + "x"})
	if resp.Status != http.StatusForbidden || resp.Code != CodeLeaseMalformed && resp.Code != CodeLeaseBadSignature {
		t.Fatalf("bad lease: %+v", resp)
	}
	resp = gate.Authorize(Request{KnightID: "SIR_HEIMDALL", Capability: "ffi:call", LeaseToken: tok})
	if resp.Code != CodeCapabilityDenied {
		t.Fatalf("capability denied: %+v", resp)
	}
	resp = gate.Authorize(Request{KnightID: "SIR_BORIS", Capability: "bifrost:route", LeaseToken: tok})
	if resp.Code != CodeKnightMismatch {
		t.Fatalf("knight mismatch: %+v", resp)
	}
	if err := leases.Revoke("SIR_HEIMDALL-lease"); err != nil {
		t.Fatalf("revoke: %v", err)
	}
	resp = gate.Authorize(Request{KnightID: "SIR_HEIMDALL", Capability: "bifrost:route", LeaseToken: tok})
	if resp.Code != CodeLeaseRevoked {
		t.Fatalf("revoked lease: %+v", resp)
	}
	// Expired lease (fresh, not revoked id).
	tok2 := issueLease(t, leases, now, "SIR_BORIS", "bifrost:route")
	leases.SetClock(func() time.Time { return now.Add(2 * time.Minute) })
	resp = gate.Authorize(Request{KnightID: "SIR_BORIS", Capability: "bifrost:route", LeaseToken: tok2})
	if resp.Code != CodeLeaseExpired {
		t.Fatalf("expired lease: %+v", resp)
	}
}

func TestAuthorizeArmorRules(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	gate, leases := newTestGate(t, now)
	tok := issueLease(t, leases, now, "SIR_HEIMDALL", "bifrost:route")

	base := Request{KnightID: "SIR_HEIMDALL", Capability: "bifrost:route", LeaseToken: tok}

	secret := base
	secret.Args = []string{"decrypt", "master-PASSWORD"}
	resp := gate.Authorize(secret)
	if resp.Code != CodeSecretRoute {
		t.Fatalf("secret: %+v", resp)
	}

	high := base
	high.Risk = 80
	resp = gate.Authorize(high)
	if resp.Code != CodeHumanGateRequired {
		t.Fatalf("human gate required: %+v", resp)
	}
	high.OperatorToken = "operator-secret"
	if resp = gate.Authorize(high); resp.Status != http.StatusOK {
		t.Fatalf("operator gate: %+v", resp)
	}

	badRisk := base
	badRisk.Risk = 101
	if resp = gate.Authorize(badRisk); resp.Code != CodeInvalidRisk {
		t.Fatalf("invalid risk: %+v", resp)
	}
}

func TestMiddlewareHTTP(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	gate, leases := newTestGate(t, now)
	tok := issueLease(t, leases, now, "SIR_HEIMDALL", "bifrost:route")

	handler := gate.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("routed"))
	}))

	// Allowed request reaches the next handler.
	req := httptest.NewRequest(http.MethodPost, "/ffi", nil)
	req.Header.Set("X-Camelot-Knight", "SIR_HEIMDALL")
	req.Header.Set("X-Camelot-Capability", "bifrost:route")
	req.Header.Set("X-Camelot-Lease", tok)
	req.Header.Set("X-Camelot-Risk", "10")
	req.Header.Add("X-Camelot-Arg", "status")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || rec.Body.String() != "routed" {
		t.Fatalf("allowed: %d %q", rec.Code, rec.Body.String())
	}

	// Revoked lease gives 403 with the Excalibur code, and never reaches next.
	if err := leases.Revoke("SIR_HEIMDALL-lease"); err != nil {
		t.Fatalf("revoke: %v", err)
	}
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("revoked status: %d", rec.Code)
	}
	if got := rec.Body.String(); !contains(got, CodeLeaseRevoked) {
		t.Fatalf("revoked body: %q", got)
	}

	// Missing lease.
	req2 := httptest.NewRequest(http.MethodPost, "/ffi", nil)
	req2.Header.Set("X-Camelot-Knight", "SIR_HEIMDALL")
	req2.Header.Set("X-Camelot-Capability", "bifrost:route")
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req2)
	if rec.Code != http.StatusForbidden || !contains(rec.Body.String(), CodeMissingLease) {
		t.Fatalf("missing lease: %d %q", rec.Code, rec.Body.String())
	}
}

func contains(s, sub string) bool {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return true
		}
	}
	return false
}

func TestRateLimitPerKnight(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	gate, leases := newTestGate(t, now)
	lim := NewRateLimiter(10, 2)
	lim.SetClock(func() time.Time { return now })
	gate.SetRateLimiter(lim)
	tokA := issueLease(t, leases, now, "SIR_A", "bifrost:route")
	tokB := issueLease(t, leases, now, "SIR_B", "bifrost:route")

	req := func(knight, tok string) Response {
		return gate.Authorize(Request{KnightID: knight, Capability: "bifrost:route", LeaseToken: tok})
	}
	if r := req("SIR_A", tokA); r.Status != http.StatusOK {
		t.Fatalf("first A: %+v", r)
	}
	if r := req("SIR_A", tokA); r.Status != http.StatusOK {
		t.Fatalf("second A: %+v", r)
	}
	if r := req("SIR_A", tokA); r.Status != http.StatusTooManyRequests || r.Code != CodeRateLimited {
		t.Fatalf("third A must be rate limited: %+v", r)
	}
	// Knight B has its own bucket.
	if r := req("SIR_B", tokB); r.Status != http.StatusOK {
		t.Fatalf("B must not be limited by A: %+v", r)
	}
	// After time passes the bucket refills.
	now = now.Add(time.Second)
	if r := req("SIR_A", tokA); r.Status != http.StatusOK {
		t.Fatalf("A after refill: %+v", r)
	}
}

func TestRateLimiterBucketCap(t *testing.T) {
	lim := NewRateLimiter(100, 5)
	lim.maxBuckets = 3
	for _, k := range []string{"a", "b", "c", "d", "e"} {
		if !lim.Allow(k) {
			t.Fatalf("allow %s", k)
		}
	}
	if lim.BucketCount() > 3 {
		t.Fatalf("bucket count must stay bounded, got %d", lim.BucketCount())
	}
	if (*RateLimiter)(nil).Allow("x") != true {
		t.Fatal("nil limiter must allow")
	}
	if !NewRateLimiter(0, 1).Allow("x") {
		t.Fatal("rps 0 disables limiting")
	}
}

func TestGateMetricsSnapshot(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	gate, _ := newTestGate(t, now)
	_ = gate.Authorize(Request{})
	text := gate.MetricsText()
	if !contains(text, `camelot_bifrost_requests_total{code="`+CodeMissingLease+`"} 1`) {
		t.Fatalf("metrics text: %q", text)
	}
	if got := gate.Snapshot()[CodeMissingLease]; got != 1 {
		t.Fatalf("snapshot count: %d", got)
	}
}
