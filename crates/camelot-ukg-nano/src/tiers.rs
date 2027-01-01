//! Production Architecture — Tiers 1 through 4 Native Rust Invariants
//! ===================================================================
//! Assimilated from "Production Architecture — Tiers 1 through 4" under
//! Camelot Assimilation Protocol v1 (Native Pentad Rust, zero Python).
//!
//! Enforces:
//!   - Downward-only cross-tier dependency invariant (T3 -> T2 -> T1 -> T0)
//!   - Tier 2 cross-domain reference DAG cycle detection (GAP-19 / D202)
//!   - Tier 2 advisory-only reputation derivation (never overrides signatures)
//!   - Tier 4 Rune capability lease bounds (no network by default, bounded TTL)
//!   - Tier 4 append-only rollback safety verification

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TierBlueprint {
    pub tier: u8,
    pub name: String,
    pub runtime_planes: String,
    pub verify_local_path: String,
    pub summary: String,
}

pub fn canonical_tier_blueprints() -> Vec<TierBlueprint> {
    vec![
        TierBlueprint {
            tier: 1,
            name: "External Verifiability Fabric".into(),
            runtime_planes: "RP2/RP4".into(),
            verify_local_path: "/verify_local".into(),
            summary: "W3C VCs, DIDs, capabilities, and state proofs derived from log + root key".into(),
        },
        TierBlueprint {
            tier: 2,
            name: "Federation Fabric".into(),
            runtime_planes: "RP2/RP3".into(),
            verify_local_path: "/verify_local".into(),
            summary: "Parent-child anchors, acyclic cross-domain references, advisory reputation, membership domain".into(),
        },
        TierBlueprint {
            tier: 3,
            name: "Runtime Platform".into(),
            runtime_planes: "RP3/RP4".into(),
            verify_local_path: "/verify_local".into(),
            summary: "API-driven assimilation orchestrator, deterministic evidence generators, dependency graph, revocation propagation".into(),
        },
        TierBlueprint {
            tier: 4,
            name: "Governance Meta-Fabric".into(),
            runtime_planes: "RP1/RP6".into(),
            verify_local_path: "/verify_local".into(),
            summary: "Continuous policy engine, compliance attestations, append-only rollbacks, sandboxed runes, incident playbooks".into(),
        },
    ]
}

/// Cross-tier dependency invariant: dependencies MUST flow downward only
/// (a higher tier may read a lower or equal tier; a lower tier never requires a higher tier).
pub fn verify_downward_dependency(caller_tier: u8, target_tier: u8) -> Result<(), String> {
    if caller_tier >= target_tier {
        Ok(())
    } else {
        Err(format!(
            "TIER_VIOLATION: Tier {} cannot depend on higher Tier {} (dependencies must flow downward only)",
            caller_tier, target_tier
        ))
    }
}

/// Tier 2 cross-domain reference DAG cycle detector (D202 / GAP-19).
/// `edges` maps `domain_id -> referenced_domain_ids`. Returns `Err(cycle_path)` if a cycle exists.
pub fn check_reference_acyclic(edges: &BTreeMap<String, Vec<String>>) -> Result<(), Vec<String>> {
    let mut visited: BTreeSet<String> = BTreeSet::new();
    let mut stack: BTreeSet<String> = BTreeSet::new();
    let mut path: Vec<String> = Vec::new();

    fn dfs(
        node: &str,
        edges: &BTreeMap<String, Vec<String>>,
        visited: &mut BTreeSet<String>,
        stack: &mut BTreeSet<String>,
        path: &mut Vec<String>,
    ) -> Result<(), Vec<String>> {
        if stack.contains(node) {
            let mut cycle = path.clone();
            cycle.push(node.to_string());
            return Err(cycle);
        }
        if visited.contains(node) {
            return Ok(());
        }

        visited.insert(node.to_string());
        stack.insert(node.to_string());
        path.push(node.to_string());

        if let Some(neighbors) = edges.get(node) {
            for next in neighbors {
                dfs(next, edges, visited, stack, path)?;
            }
        }

        path.pop();
        stack.remove(node);
        Ok(())
    }

    for node in edges.keys() {
        if !visited.contains(node) {
            dfs(node, edges, &mut visited, &mut stack, &mut path)?;
        }
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReputationScore {
    pub bridge_id: String,
    pub uptime: f64,
    pub stability: f64,
    pub longevity: f64,
    pub score: f64,
    /// Constitutional invariant: reputation is advisory only, never overrides signature verification.
    pub advisory_only: bool,
}

/// Tier 2 Reputation derivation (pure function of log counts; advisory only).
pub fn derive_reputation(
    bridge_id: &str,
    leases_held: usize,
    checkpoints_signed: usize,
    recoveries: usize,
    epochs: usize,
) -> ReputationScore {
    let uptime = (checkpoints_signed as f64 / leases_held.max(1) as f64).min(1.0);
    let stability = (1.0 - (recoveries as f64 / 10.0).min(1.0)).max(0.0);
    let longevity = (epochs as f64 / 20.0).min(1.0);
    let score = 0.5 * uptime + 0.3 * stability + 0.2 * longevity;

    ReputationScore {
        bridge_id: bridge_id.to_string(),
        uptime,
        stability,
        longevity,
        score,
        advisory_only: true,
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RuneLeaseCapabilities {
    pub network_destinations: Vec<String>,
    pub allowed_domains: Vec<String>,
    pub allowed_entry_types: Vec<String>,
    pub max_duration_seconds: u64,
    pub sandbox_runtime: String,
}

/// Tier 4 Rune execution guard: enforces sandboxed runtime, bounded duration,
/// and no-network-by-default unless explicitly allowlisted.
pub fn validate_rune_lease(caps: &RuneLeaseCapabilities, require_airgap: bool) -> Result<(), String> {
    if caps.sandbox_runtime != "wasm" && caps.sandbox_runtime != "gvisor" {
        return Err(format!(
            "RUNE_SANDBOX_VIOLATION: unsupported runtime '{}' (must be 'wasm' or 'gvisor')",
            caps.sandbox_runtime
        ));
    }
    if caps.max_duration_seconds == 0 || caps.max_duration_seconds > 300 {
        return Err(format!(
            "RUNE_TTL_VIOLATION: max_duration_seconds={} must be in 1..=300",
            caps.max_duration_seconds
        ));
    }
    if require_airgap && !caps.network_destinations.is_empty() {
        return Err("RUNE_NETWORK_VIOLATION: airgapped rune cannot declare network destinations".into());
    }
    if caps.allowed_domains.is_empty() && !caps.allowed_entry_types.is_empty() {
        return Err("RUNE_SCOPE_VIOLATION: write entry types require explicit allowed_domains".into());
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RollbackPrecheck {
    pub prior_version_was_active: bool,
    pub prior_evidence_resolvable: bool,
    pub prior_dependencies_active: bool,
    pub rewrites_history: bool,
}

/// Tier 4 Rollback safety verification (append-only, never rewrites log history).
pub fn validate_rollback_safety(check: &RollbackPrecheck) -> Result<(), Vec<String>> {
    let mut errors = Vec::new();
    if check.rewrites_history {
        errors.push("ROLLBACK_INVARIANT: rollback must be an append-only entry, never a history rewrite".into());
    }
    if !check.prior_version_was_active {
        errors.push("ROLLBACK_SAFETY: prior version manifest was never previously active".into());
    }
    if !check.prior_evidence_resolvable {
        errors.push("ROLLBACK_SAFETY: prior version evidence hashes do not resolve in CAS".into());
    }
    if !check.prior_dependencies_active {
        errors.push("ROLLBACK_SAFETY: prior version dependencies are not active/resolvable".into());
    }
    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn downward_only_tier_dependencies_are_enforced() {
        assert!(verify_downward_dependency(3, 2).is_ok());
        assert!(verify_downward_dependency(4, 1).is_ok());
        assert!(verify_downward_dependency(2, 2).is_ok());
        assert!(verify_downward_dependency(2, 3).is_err());
        assert!(verify_downward_dependency(1, 4).is_err());
    }

    #[test]
    fn cross_domain_cycle_detection_accepts_dag_and_rejects_cycles() {
        let mut dag = BTreeMap::new();
        dag.insert("td-app".into(), vec!["td-policy".into(), "td-source".into()]);
        dag.insert("td-policy".into(), vec!["td-root".into()]);
        dag.insert("td-source".into(), vec!["td-root".into()]);
        assert!(check_reference_acyclic(&dag).is_ok());

        dag.insert("td-root".into(), vec!["td-app".into()]);
        assert!(check_reference_acyclic(&dag).is_err());
    }

    #[test]
    fn reputation_is_deterministic_and_strictly_advisory() {
        let rep = derive_reputation("bridge-a", 10, 10, 0, 20);
        assert!(rep.advisory_only);
        assert!((rep.score - 1.0).abs() < 1e-9);

        let degraded = derive_reputation("bridge-b", 10, 5, 5, 10);
        assert!(degraded.advisory_only);
        assert!((degraded.score - 0.5).abs() < 1e-9);
    }

    #[test]
    fn rune_lease_and_rollback_safety_enforce_tier4_bounds() {
        let valid_rune = RuneLeaseCapabilities {
            network_destinations: vec![],
            allowed_domains: vec!["td-swarm-0001".into()],
            allowed_entry_types: vec!["checkpoint".into()],
            max_duration_seconds: 300,
            sandbox_runtime: "wasm".into(),
        };
        assert!(validate_rune_lease(&valid_rune, true).is_ok());

        let unsafe_rune = RuneLeaseCapabilities {
            network_destinations: vec!["https://evil.example".into()],
            allowed_domains: vec![],
            allowed_entry_types: vec!["checkpoint".into()],
            max_duration_seconds: 999,
            sandbox_runtime: "bash".into(),
        };
        assert!(validate_rune_lease(&unsafe_rune, true).is_err());

        let safe_rb = RollbackPrecheck {
            prior_version_was_active: true,
            prior_evidence_resolvable: true,
            prior_dependencies_active: true,
            rewrites_history: false,
        };
        assert!(validate_rollback_safety(&safe_rb).is_ok());

        let unsafe_rb = RollbackPrecheck {
            prior_version_was_active: false,
            prior_evidence_resolvable: false,
            prior_dependencies_active: true,
            rewrites_history: true,
        };
        assert_eq!(validate_rollback_safety(&unsafe_rb).unwrap_err().len(), 3);
    }
}
