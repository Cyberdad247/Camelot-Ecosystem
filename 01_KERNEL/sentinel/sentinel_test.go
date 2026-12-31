// SPDX-License-Identifier: MIT
package sentinel

import (
	"errors"
	"strings"
	"testing"
	"time"
)

func testLease(now time.Time) Lease {
	return Lease{
		ID:           "lease-1",
		KnightID:     "SIR_HEIMDALL",
		Capabilities: []string{"bifrost:route", "ffi:call"},
		IssuedAt:     now.Unix(),
		ExpiresAt:    now.Add(time.Minute).Unix(),
	}
}

func TestLeaseIssueAndValidate(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	v := NewLeaseValidator([]byte("test-key"))
	v.SetClock(func() time.Time { return now })

	tok, err := v.Issue(testLease(now))
	if err != nil {
		t.Fatalf("issue: %v", err)
	}
	l, err := v.Validate(tok)
	if err != nil {
		t.Fatalf("validate: %v", err)
	}
	if l.ID != "lease-1" || l.KnightID != "SIR_HEIMDALL" {
		t.Fatalf("bad lease: %+v", l)
	}
	if _, err := v.ValidateCapability(tok, "ffi:call"); err != nil {
		t.Fatalf("capability: %v", err)
	}
	if _, err := v.ValidateCapability(tok, "root:exec"); !errors.Is(err, ErrCapabilityDenied) {
		t.Fatalf("want capability denied, got %v", err)
	}
}

func TestLeaseRejectsTamperExpiryAndRevocation(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	v := NewLeaseValidator([]byte("test-key"))
	v.SetClock(func() time.Time { return now })
	tok, err := v.Issue(testLease(now))
	if err != nil {
		t.Fatalf("issue: %v", err)
	}

	if _, err := v.Validate("not-a-token"); !errors.Is(err, ErrMalformed) {
		t.Fatalf("malformed: %v", err)
	}
	// Flip the last signature character.
	tampered := tok[:len(tok)-1] + string(tok[len(tok)-1]^1)
	if _, err := v.Validate(tampered); !errors.Is(err, ErrBadSignature) {
		t.Fatalf("tampered: %v", err)
	}
	// A validator with another key must reject the signature.
	other := NewLeaseValidator([]byte("other-key"))
	other.SetClock(func() time.Time { return now })
	if _, err := other.Validate(tok); !errors.Is(err, ErrBadSignature) {
		t.Fatalf("wrong key: %v", err)
	}
	// Expiry boundary: exp <= now is expired.
	v.SetClock(func() time.Time { return now.Add(time.Minute) })
	if _, err := v.Validate(tok); !errors.Is(err, ErrExpired) {
		t.Fatalf("expired: %v", err)
	}
	v.SetClock(func() time.Time { return now })
	// Revocation wins while the lease is still time-valid and signed.
	if err := v.Revoke("lease-1"); err != nil {
		t.Fatalf("revoke: %v", err)
	}
	if _, err := v.Validate(tok); !errors.Is(err, ErrRevoked) {
		t.Fatalf("revoked: %v", err)
	}
}

func TestLeaseIssueRejectsBadFields(t *testing.T) {
	v := NewLeaseValidator([]byte("k"))
	bad := []Lease{
		{},
		{ID: "a", KnightID: "k", Capabilities: []string{"x"}, IssuedAt: 10, ExpiresAt: 10},
		{ID: "a", KnightID: "k", Capabilities: []string{"x"}, IssuedAt: 0, ExpiresAt: 10},
	}
	for i, l := range bad {
		if _, err := v.Issue(l); !errors.Is(err, ErrInvalidLease) {
			t.Fatalf("case %d: want invalid lease, got %v", i, err)
		}
	}
}

func TestAgentArmorSecretsAndHumanGate(t *testing.T) {
	armor := NewAgentArmor("operator-secret")

	d := armor.Evaluate(Action{Args: []string{"read", "/etc/API_TOKEN"}}, "")
	if d.Allow || d.Route != RouteSirGhost || d.Code != ArmorSecretRoute {
		t.Fatalf("secret route: %+v", d)
	}
	d = armor.Evaluate(Action{Args: []string{"rotate", "ssh-key"}}, "operator-secret")
	if d.Allow || d.Route != RouteSirGhost {
		t.Fatalf("secret overrides operator token: %+v", d)
	}
	d = armor.Evaluate(Action{Args: []string{"deploy"}, Risk: 80}, "")
	if d.Allow || d.Route != RouteHumanGate || d.Code != ArmorHumanGateRequired {
		t.Fatalf("human gate required: %+v", d)
	}
	d = armor.Evaluate(Action{Args: []string{"deploy"}, Risk: 80}, "wrong-token")
	if d.Allow {
		t.Fatalf("wrong operator token must deny: %+v", d)
	}
	d = armor.Evaluate(Action{Args: []string{"deploy"}, Risk: 80}, "operator-secret")
	if !d.Allow || d.Route != RouteHumanGate {
		t.Fatalf("verified operator: %+v", d)
	}
	// No configured operator token means HUMAN_GATE can never open.
	closed := NewAgentArmor("")
	if d := closed.Evaluate(Action{Risk: 50}, "anything"); d.Allow {
		t.Fatalf("armor without operator token opened gate: %+v", d)
	}
	d = armor.Evaluate(Action{Args: []string{"status"}, Risk: 10}, "")
	if !d.Allow || d.Route != RouteAllow {
		t.Fatalf("low risk: %+v", d)
	}
	d = armor.Evaluate(Action{Args: []string{"status"}, Risk: 101}, "")
	if d.Allow || d.Code != ArmorInvalidRisk {
		t.Fatalf("invalid risk: %+v", d)
	}
}

func TestKeyRingIssueAndRotation(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	v, err := NewKeyRing("k2", map[string][]byte{"k1": []byte("key-one"), "k2": []byte("key-two")})
	if err != nil {
		t.Fatalf("keyring: %v", err)
	}
	v.SetClock(func() time.Time { return now })

	tok, err := v.Issue(testLease(now))
	if err != nil {
		t.Fatalf("issue: %v", err)
	}
	if !strings.HasPrefix(tok, "v2.k2.") {
		t.Fatalf("want v2.k2 token, got %q", tok[:12])
	}
	if _, err := v.Validate(tok); err != nil {
		t.Fatalf("validate v2: %v", err)
	}

	// A validator that only knows k1 must reject k2 and report unknown key.
	old, err := NewKeyRing("k1", map[string][]byte{"k1": []byte("key-one")})
	if err != nil {
		t.Fatalf("old keyring: %v", err)
	}
	old.SetClock(func() time.Time { return now })
	if _, err := old.Validate(tok); !errors.Is(err, ErrUnknownKey) {
		t.Fatalf("want unknown key, got %v", err)
	}

	// Tokens issued before rotation stay valid while the old key is kept.
	oldTok, err := old.Issue(testLease(now))
	if err != nil {
		t.Fatalf("old issue: %v", err)
	}
	if _, err := v.Validate(oldTok); err != nil {
		t.Fatalf("old token after rotation: %v", err)
	}
	if err := v.RetireKey("k1"); err != nil {
		t.Fatalf("retire: %v", err)
	}
	if _, err := v.Validate(oldTok); !errors.Is(err, ErrUnknownKey) {
		t.Fatalf("retired key must fail, got %v", err)
	}

	// Legacy v1 tokens still validate with NewLeaseValidator.
	legacy := NewLeaseValidator([]byte("legacy-key"))
	legacy.SetClock(func() time.Time { return now })
	lt, err := legacy.Issue(testLease(now))
	if err != nil || !strings.HasPrefix(lt, "v1.") {
		t.Fatalf("legacy issue: %q err=%v", lt, err)
	}
	if _, err := legacy.Validate(lt); err != nil {
		t.Fatalf("legacy validate: %v", err)
	}
}

func TestRevocationEntryExpiresAndStaysBounded(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	store := NewMemoryRevocationStore(2)
	store.SetClock(func() time.Time { return now })
	if err := store.Revoke("a", now.Add(time.Minute)); err != nil {
		t.Fatalf("revoke a: %v", err)
	}
	if err := store.Revoke("b", now.Add(2*time.Minute)); err != nil {
		t.Fatalf("revoke b: %v", err)
	}
	if err := store.Revoke("c", now.Add(3*time.Minute)); err != nil {
		t.Fatalf("revoke c: %v", err)
	}
	if store.Len() != 2 {
		t.Fatalf("store must stay bounded at 2, got %d", store.Len())
	}
	// "a" had the earliest expiry, so it is the evicted entry.
	if ok, _ := store.IsRevoked("a"); ok {
		t.Fatal("a should be evicted")
	}
	if ok, _ := store.IsRevoked("c"); !ok {
		t.Fatal("c should stay revoked")
	}
	// After expiry passes, entries are pruned.
	now = now.Add(10 * time.Minute)
	if ok, _ := store.IsRevoked("c"); ok {
		t.Fatal("expired revocation entry must be pruned")
	}
	if store.Len() != 0 {
		t.Fatalf("want empty store, got %d", store.Len())
	}
}

func TestRevokeUntilKeepsTokenRejected(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	v := NewLeaseValidator([]byte("test-key"))
	v.SetClock(func() time.Time { return now })
	tok, err := v.Issue(testLease(now))
	if err != nil {
		t.Fatalf("issue: %v", err)
	}
	if err := v.RevokeUntil("lease-1", now.Add(time.Minute)); err != nil {
		t.Fatalf("revoke until: %v", err)
	}
	if _, err := v.Validate(tok); !errors.Is(err, ErrRevoked) {
		t.Fatalf("want revoked, got %v", err)
	}
}
