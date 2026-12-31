// SPDX-License-Identifier: MIT
// Package bifrost is the FFI gate in front of Bifrost routes.
//
// Gate 1: a signed, unrevoked, unexpired lease must match the Knight and carry
// the requested capability. Gate 2: AgentArmor v2.0 routes secret-bearing calls
// to air-gapped SIR_GHOST and holds risk >= 50 on HUMAN_GATE.
// Every denial returns HTTP 403 with an EXCALIBUR_403_* code.
package bifrost

import (
	"encoding/json"
	"errors"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"

	"camelot/kernel/sentinel"
)

const (
	CodeOK                = "EXCALIBUR_200_OK"
	CodeMissingLease      = "EXCALIBUR_403_MISSING_LEASE"
	CodeLeaseMalformed    = "EXCALIBUR_403_LEASE_MALFORMED"
	CodeLeaseBadSignature = "EXCALIBUR_403_LEASE_BAD_SIGNATURE"
	CodeLeaseExpired      = "EXCALIBUR_403_LEASE_EXPIRED"
	CodeLeaseRevoked      = "EXCALIBUR_403_LEASE_REVOKED"
	CodeKnightMismatch    = "EXCALIBUR_403_KNIGHT_MISMATCH"
	CodeCapabilityDenied  = "EXCALIBUR_403_CAPABILITY_DENIED"
	CodeSecretRoute       = "EXCALIBUR_403_SECRET_ROUTE"
	CodeHumanGateRequired = "EXCALIBUR_403_HUMAN_GATE"
	CodeInvalidRisk       = "EXCALIBUR_403_INVALID_RISK"
	CodeRevocationDown    = "EXCALIBUR_403_REVOCATION_UNAVAILABLE"
	CodeRateLimited       = "EXCALIBUR_429_RATE_LIMITED"
)

// Request is one route/FFI call to authorize.
type Request struct {
	KnightID      string
	Capability    string
	LeaseToken    string
	Args          []string
	Risk          int
	OperatorToken string
}

// Response is the gate verdict. Status is 200 when allowed, 403 otherwise.
type Response struct {
	Status  int    `json:"status"`
	Code    string `json:"code"`
	Message string `json:"message"`
}

func deny(code, message string) Response {
	return Response{Status: http.StatusForbidden, Code: code, Message: message}
}

// Gate combines the lease validator, AgentArmor v2.0, and an optional
// per-Knight rate limiter. It also counts verdicts by code for /metrics.
type Gate struct {
	leases  *sentinel.LeaseValidator
	armor   *sentinel.AgentArmor
	limiter *RateLimiter

	metricsMu sync.Mutex
	codes     map[string]uint64
}

func NewGate(leases *sentinel.LeaseValidator, armor *sentinel.AgentArmor) *Gate {
	return &Gate{leases: leases, armor: armor, codes: map[string]uint64{}}
}

// SetRateLimiter enables per-Knight rate limiting. nil disables it.
func (g *Gate) SetRateLimiter(l *RateLimiter) { g.limiter = l }

// Snapshot returns a copy of the verdict counters keyed by response code.
func (g *Gate) Snapshot() map[string]uint64 {
	g.metricsMu.Lock()
	defer g.metricsMu.Unlock()
	out := make(map[string]uint64, len(g.codes))
	for k, v := range g.codes {
		out[k] = v
	}
	return out
}

// MetricsText renders the verdict counters in Prometheus text format.
func (g *Gate) MetricsText() string {
	snap := g.Snapshot()
	keys := make([]string, 0, len(snap))
	for k := range snap {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var b strings.Builder
	b.WriteString("# HELP camelot_bifrost_requests_total Gate verdicts by code.\n")
	b.WriteString("# TYPE camelot_bifrost_requests_total counter\n")
	for _, code := range keys {
		b.WriteString(`camelot_bifrost_requests_total{code="`)
		b.WriteString(code)
		b.WriteString(`"} `)
		b.WriteString(strconv.FormatUint(snap[code], 10))
		b.WriteByte('\n')
	}
	return b.String()
}

func (g *Gate) countCode(code string) {
	g.metricsMu.Lock()
	if g.codes == nil {
		g.codes = map[string]uint64{}
	}
	g.codes[code]++
	g.metricsMu.Unlock()
}

func leaseErrorCode(err error) (string, string) {
	switch {
	case errors.Is(err, sentinel.ErrMalformed):
		return CodeLeaseMalformed, "lease token is malformed"
	case errors.Is(err, sentinel.ErrBadSignature):
		return CodeLeaseBadSignature, "lease signature does not verify"
	case errors.Is(err, sentinel.ErrExpired):
		return CodeLeaseExpired, "lease has expired"
	case errors.Is(err, sentinel.ErrRevoked):
		return CodeLeaseRevoked, "lease was revoked"
	case errors.Is(err, sentinel.ErrCapabilityDenied):
		return CodeCapabilityDenied, "lease does not carry the requested capability"
	case errors.Is(err, sentinel.ErrRevocationUnavailable):
		return CodeRevocationDown, "revocation store is unavailable"
	case errors.Is(err, sentinel.ErrUnknownKey):
		return CodeLeaseBadSignature, "lease was signed with an unknown key id"
	default:
		return CodeLeaseMalformed, "lease could not be validated"
	}
}

// Authorize runs the rate limit, Gate 1 (lease), then Gate 2 (AgentArmor),
// and counts the verdict for metrics.
func (g *Gate) Authorize(req Request) Response {
	resp := g.authorize(req)
	g.countCode(resp.Code)
	return resp
}

func (g *Gate) authorize(req Request) Response {
	if req.LeaseToken == "" {
		return deny(CodeMissingLease, "lease token is required")
	}
	if req.KnightID == "" || req.Capability == "" {
		return Response{Status: http.StatusBadRequest, Code: "EXCALIBUR_400_BAD_REQUEST", Message: "knight and capability are required"}
	}
	if !g.limiter.Allow(req.KnightID) {
		return Response{Status: http.StatusTooManyRequests, Code: CodeRateLimited, Message: "rate limit exceeded for this Knight"}
	}
	lease, err := g.leases.ValidateCapability(req.LeaseToken, req.Capability)
	if err != nil {
		code, msg := leaseErrorCode(err)
		return deny(code, msg)
	}
	if lease.KnightID != req.KnightID {
		return deny(CodeKnightMismatch, "lease belongs to a different Knight")
	}

	decision := g.armor.Evaluate(sentinel.Action{
		KnightID:   req.KnightID,
		Capability: req.Capability,
		Args:       req.Args,
		Risk:       req.Risk,
	}, req.OperatorToken)
	if !decision.Allow {
		switch decision.Code {
		case sentinel.ArmorSecretRoute:
			return deny(CodeSecretRoute, decision.Reason)
		case sentinel.ArmorHumanGateRequired:
			return deny(CodeHumanGateRequired, decision.Reason)
		case sentinel.ArmorInvalidRisk:
			return deny(CodeInvalidRisk, decision.Reason)
		default:
			return deny(CodeHumanGateRequired, decision.Reason)
		}
	}
	return Response{Status: http.StatusOK, Code: CodeOK, Message: "authorized"}
}

// Middleware checks X-Camelot-* headers before calling next.
// Headers: X-Camelot-Knight, X-Camelot-Capability, X-Camelot-Lease,
// X-Camelot-Operator, X-Camelot-Risk, and repeated X-Camelot-Arg.
func (g *Gate) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		risk, _ := strconv.Atoi(r.Header.Get("X-Camelot-Risk"))
		req := Request{
			KnightID:      r.Header.Get("X-Camelot-Knight"),
			Capability:    r.Header.Get("X-Camelot-Capability"),
			LeaseToken:    r.Header.Get("X-Camelot-Lease"),
			Args:          r.Header.Values("X-Camelot-Arg"),
			Risk:          risk,
			OperatorToken: r.Header.Get("X-Camelot-Operator"),
		}
		resp := g.Authorize(req)
		if resp.Status != http.StatusOK {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(resp.Status)
			_ = json.NewEncoder(w).Encode(resp)
			return
		}
		next.ServeHTTP(w, r)
	})
}
