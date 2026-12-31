// SPDX-License-Identifier: MIT
// Package sentinel holds AgentArmor v2.0 and the HMAC lease gate that protects
// Camelot-OS FFI and edge routes.
package sentinel

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"time"
)

var (
	ErrMalformed             = errors.New("lease: malformed token")
	ErrBadSignature          = errors.New("lease: bad signature")
	ErrExpired               = errors.New("lease: expired")
	ErrRevoked               = errors.New("lease: revoked")
	ErrCapabilityDenied      = errors.New("lease: capability denied")
	ErrInvalidLease          = errors.New("lease: invalid lease fields")
	ErrUnknownKey            = errors.New("lease: unknown key id")
	ErrRevocationUnavailable = errors.New("lease: revocation store unavailable")
)

// DefaultRevocationTTL bounds how long a bare Revoke(id) entry is kept when the
// caller does not know the lease expiry. Use RevokeUntil for a known expiry.
const DefaultRevocationTTL = 24 * time.Hour

// Lease is a short-lived capability grant for one Knight.
type Lease struct {
	ID           string   `json:"id"`
	KnightID     string   `json:"knight"`
	Capabilities []string `json:"caps"`
	IssuedAt     int64    `json:"iat"`
	ExpiresAt    int64    `json:"exp"`
}

// HasCapability reports whether the lease carries the named capability.
func (l Lease) HasCapability(cap string) bool {
	for _, c := range l.Capabilities {
		if c == cap {
			return true
		}
	}
	return false
}

// RevocationStore keeps revoked lease IDs until their expiry. Implementations
// can be local (MemoryRevocationStore) or shared across router replicas
// (RedisRevocationStore).
type RevocationStore interface {
	// Revoke records id as revoked until expiresAt.
	Revoke(id string, expiresAt time.Time) error
	// IsRevoked reports whether id is currently revoked.
	IsRevoked(id string) (bool, error)
}

// LeaseValidator issues and verifies HMAC-SHA256 lease tokens.
//
// Legacy tokens are `v1.<base64url(json)>.<base64url(hmac)>` and use the
// primary key. Keyring tokens are
// `v2.<kid>.<base64url(json)>.<base64url(hmac)>`; the key ID lets an operator
// rotate keys with a short overlap window. A revoked lease ID stays rejected
// even if its signature and expiry are still valid.
type LeaseValidator struct {
	mu        sync.Mutex
	key       []byte
	keys      map[string][]byte
	activeKid string
	now       func() time.Time
	store     RevocationStore
}

// NewLeaseValidator creates a validator with one legacy (v1) key and a bounded
// in-memory revocation store.
func NewLeaseValidator(key []byte) *LeaseValidator {
	return &LeaseValidator{
		key:   append([]byte(nil), key...),
		now:   time.Now,
		store: NewMemoryRevocationStore(DefaultMaxRevocations),
	}
}

// NewKeyRing creates a validator that issues v2 tokens with activeKid. All
// keys in keys are accepted, so an old key keeps verifying during rotation.
func NewKeyRing(activeKid string, keys map[string][]byte) (*LeaseValidator, error) {
	if activeKid == "" || len(keys) == 0 || keys[activeKid] == nil || len(keys[activeKid]) == 0 {
		return nil, ErrInvalidLease
	}
	v := NewLeaseValidator(keys[activeKid])
	v.keys = make(map[string][]byte, len(keys))
	for kid, k := range keys {
		if err := validKeyID(kid); err != nil {
			return nil, err
		}
		if len(k) == 0 {
			return nil, ErrInvalidLease
		}
		v.keys[kid] = append([]byte(nil), k...)
	}
	v.activeKid = activeKid
	return v, nil
}

func validKeyID(kid string) error {
	if kid == "" || strings.ContainsAny(kid, ". \t\r\n") {
		return ErrInvalidLease
	}
	return nil
}

// RotateKey adds (or replaces) a key and makes it the active signing key.
func (v *LeaseValidator) RotateKey(kid string, key []byte) error {
	if err := validKeyID(kid); err != nil {
		return err
	}
	if len(key) == 0 {
		return ErrInvalidLease
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.keys == nil {
		v.keys = map[string][]byte{}
	}
	v.keys[kid] = append([]byte(nil), key...)
	v.activeKid = kid
	v.key = append([]byte(nil), key...)
	return nil
}

// RetireKey removes an old key. The active key cannot be retired.
func (v *LeaseValidator) RetireKey(kid string) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	if kid == "" {
		return ErrInvalidLease
	}
	if kid == v.activeKid {
		return ErrInvalidLease
	}
	delete(v.keys, kid)
	return nil
}

// ActiveKeyID returns the active v2 key ID, or "" in legacy v1 mode.
func (v *LeaseValidator) ActiveKeyID() string {
	v.mu.Lock()
	defer v.mu.Unlock()
	return v.activeKid
}

// SetRevocationStore replaces the revocation backend (for example with a
// shared Redis store).
func (v *LeaseValidator) SetRevocationStore(store RevocationStore) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if store == nil {
		store = NewMemoryRevocationStore(DefaultMaxRevocations)
	}
	v.store = store
	if mem, ok := store.(*MemoryRevocationStore); ok {
		mem.SetClock(v.now)
	}
}

// SetClock overrides the time source (tests and deterministic hosts).
func (v *LeaseValidator) SetClock(now func() time.Time) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if now == nil {
		now = time.Now
	}
	v.now = now
	if mem, ok := v.store.(*MemoryRevocationStore); ok {
		mem.SetClock(now)
	}
}

func signWith(key []byte, prefix, body string) string {
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(prefix))
	mac.Write([]byte(body))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// Issue signs a lease. The lease must have an ID, a KnightID, a capability,
// and ExpiresAt after IssuedAt.
func (v *LeaseValidator) Issue(l Lease) (string, error) {
	if l.ID == "" || l.KnightID == "" || len(l.Capabilities) == 0 {
		return "", ErrInvalidLease
	}
	if l.IssuedAt <= 0 || l.ExpiresAt <= l.IssuedAt {
		return "", ErrInvalidLease
	}
	payload, err := json.Marshal(l)
	if err != nil {
		return "", ErrInvalidLease
	}
	body := base64.RawURLEncoding.EncodeToString(payload)

	v.mu.Lock()
	kid := v.activeKid
	key := v.keys[kid]
	legacyKey := v.key
	v.mu.Unlock()

	if kid != "" && len(key) > 0 {
		sig := signWith(key, "camelot-lease-v2."+kid+".", body)
		return "v2." + kid + "." + body + "." + sig, nil
	}
	return "v1." + body + "." + signWith(legacyKey, "camelot-lease-v1.", body), nil
}

// Validate checks the token signature, revocation, and expiry.
func (v *LeaseValidator) Validate(token string) (Lease, error) {
	parts := strings.Split(token, ".")

	var (
		body   string
		sigB64 string
		want   string
	)

	v.mu.Lock()
	primary := v.key
	keys := v.keys
	v.mu.Unlock()

	switch {
	case len(parts) == 3 && parts[0] == "v1":
		if parts[1] == "" || parts[2] == "" {
			return Lease{}, ErrMalformed
		}
		body, sigB64 = parts[1], parts[2]
		want = signWith(primary, "camelot-lease-v1.", body)
	case len(parts) == 4 && parts[0] == "v2":
		if parts[1] == "" || parts[2] == "" || parts[3] == "" {
			return Lease{}, ErrMalformed
		}
		key, ok := keys[parts[1]]
		if !ok {
			return Lease{}, ErrUnknownKey
		}
		body, sigB64 = parts[2], parts[3]
		want = signWith(key, "camelot-lease-v2."+parts[1]+".", body)
	default:
		return Lease{}, ErrMalformed
	}

	sig, err := base64.RawURLEncoding.DecodeString(sigB64)
	if err != nil {
		return Lease{}, ErrMalformed
	}
	expected, err := base64.RawURLEncoding.DecodeString(want)
	if err != nil || !hmac.Equal(sig, expected) {
		return Lease{}, ErrBadSignature
	}
	payload, err := base64.RawURLEncoding.DecodeString(body)
	if err != nil {
		return Lease{}, ErrMalformed
	}
	var l Lease
	if err := json.Unmarshal(payload, &l); err != nil {
		return Lease{}, ErrMalformed
	}

	v.mu.Lock()
	store := v.store
	now := v.now().Unix()
	v.mu.Unlock()

	if store != nil {
		isRevoked, err := store.IsRevoked(l.ID)
		if err != nil {
			return Lease{}, ErrRevocationUnavailable
		}
		if isRevoked {
			return Lease{}, ErrRevoked
		}
	}
	if l.ExpiresAt <= now {
		return Lease{}, ErrExpired
	}
	return l, nil
}

// ValidateCapability validates the token and requires the named capability.
func (v *LeaseValidator) ValidateCapability(token, capability string) (Lease, error) {
	l, err := v.Validate(token)
	if err != nil {
		return Lease{}, err
	}
	if !l.HasCapability(capability) {
		return Lease{}, ErrCapabilityDenied
	}
	return l, nil
}

// Revoke rejects the lease ID for DefaultRevocationTTL. Use RevokeUntil when
// the lease expiry is known.
func (v *LeaseValidator) Revoke(id string) error {
	if id == "" {
		return ErrInvalidLease
	}
	v.mu.Lock()
	now := v.now()
	store := v.store
	v.mu.Unlock()
	if store == nil {
		return nil
	}
	return store.Revoke(id, now.Add(DefaultRevocationTTL))
}

// RevokeUntil rejects the lease ID until expiresAt, then lets the entry expire
// so a shared revocation map does not grow without bound.
func (v *LeaseValidator) RevokeUntil(id string, expiresAt time.Time) error {
	if id == "" {
		return ErrInvalidLease
	}
	store, now := v.revocationTarget()
	if store == nil {
		return nil
	}
	if expiresAt.IsZero() {
		expiresAt = now.Add(DefaultRevocationTTL)
	}
	return store.Revoke(id, expiresAt)
}

func (v *LeaseValidator) revocationTarget() (RevocationStore, time.Time) {
	v.mu.Lock()
	defer v.mu.Unlock()
	return v.store, v.now()
}
