// SPDX-License-Identifier: MIT
package sentinel

import (
	"crypto/sha256"
	"crypto/subtle"
	"strings"
)

// Routes returned by AgentArmor.Evaluate.
const (
	RouteAllow     = "ALLOW"
	RouteSirGhost  = "SIR_GHOST"
	RouteHumanGate = "HUMAN_GATE"
)

// Decision codes returned by AgentArmor.Evaluate.
const (
	ArmorAllow             = "ARMOR_ALLOW"
	ArmorSecretRoute       = "ARMOR_SECRET_ROUTE"
	ArmorHumanGateRequired = "ARMOR_HUMAN_GATE_REQUIRED"
	ArmorInvalidRisk       = "ARMOR_INVALID_RISK"
	HumanGateRiskThreshold = 50
)

// Action is one tool or FFI invocation to evaluate.
type Action struct {
	KnightID   string
	Capability string
	Args       []string
	Risk       int // 0..100; >= 50 requires a human gate
}

// Decision is the armor verdict.
type Decision struct {
	Allow  bool
	Route  string
	Code   string
	Reason string
}

// AgentArmor v2.0: secret-bearing calls go to air-gapped SIR_GHOST; risk >= 50
// suspends on HUMAN_GATE unless the operator token matches.
type AgentArmor struct {
	operatorHash [32]byte
	hasOperator  bool
}

// NewAgentArmor creates the armor. An empty operator token means HUMAN_GATE
// can never be opened.
func NewAgentArmor(operatorToken string) *AgentArmor {
	a := &AgentArmor{}
	if operatorToken != "" {
		a.operatorHash = sha256.Sum256([]byte(operatorToken))
		a.hasOperator = true
	}
	return a
}

var secretWords = []string{"secret", "token", "key", "password"}

func containsSecret(args []string) bool {
	for _, arg := range args {
		s := strings.ToLower(arg)
		for _, w := range secretWords {
			if strings.Contains(s, w) {
				return true
			}
		}
	}
	return false
}

func (a *AgentArmor) operatorTokenMatches(token string) bool {
	if !a.hasOperator || token == "" {
		return false
	}
	got := sha256.Sum256([]byte(token))
	return subtle.ConstantTimeCompare(got[:], a.operatorHash[:]) == 1
}

// Evaluate returns the armor decision for one action.
func (a *AgentArmor) Evaluate(act Action, operatorToken string) Decision {
	if act.Risk < 0 || act.Risk > 100 {
		return Decision{Route: RouteHumanGate, Code: ArmorInvalidRisk, Reason: "risk out of range 0..100"}
	}
	if containsSecret(act.Args) {
		return Decision{
			Allow:  false,
			Route:  RouteSirGhost,
			Code:   ArmorSecretRoute,
			Reason: "secret-bearing argument routes to air-gapped SIR_GHOST",
		}
	}
	if act.Risk >= HumanGateRiskThreshold {
		if !a.operatorTokenMatches(operatorToken) {
			return Decision{
				Allow:  false,
				Route:  RouteHumanGate,
				Code:   ArmorHumanGateRequired,
				Reason: "risk >= 50 requires a human gate operator token",
			}
		}
		return Decision{Allow: true, Route: RouteHumanGate, Code: ArmorAllow, Reason: "human gate operator token verified"}
	}
	return Decision{Allow: true, Route: RouteAllow, Code: ArmorAllow, Reason: "risk below human gate threshold"}
}
