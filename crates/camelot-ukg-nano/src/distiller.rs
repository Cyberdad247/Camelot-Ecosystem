//! UKG_NANO Distiller — Closure · Partition · Honesty · Confidence · SHA-256
//! ==========================================================================

use crate::core::{Alpha, Gamma, Gap, OmegaElement, Status};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DistillationResult {
    pub closed: bool,
    pub partitioned: bool,
    pub honest: bool,
    pub violations: Vec<String>,
    pub built_count: usize,
    pub designed_count: usize,
    pub gap_count: usize,
    pub critical_gaps: Vec<String>,
    pub confidence: f64,
    pub integrity_hash: String,
}

/// Recursively canonicalizes JSON values with lexicographically sorted object keys
/// (matching Python `json.dumps(..., sort_keys=True, separators=(",", ":"))`).
pub fn canonicalize_json(value: &Value) -> Value {
    match value {
        Value::Object(map) => {
            let mut sorted: BTreeMap<String, Value> = BTreeMap::new();
            for (k, v) in map {
                sorted.insert(k.clone(), canonicalize_json(v));
            }
            let mut out = Map::new();
            for (k, v) in sorted {
                out.insert(k, v);
            }
            Value::Object(out)
        }
        Value::Array(arr) => Value::Array(arr.iter().map(canonicalize_json).collect()),
        other => other.clone(),
    }
}

pub fn compute_integrity_hash(
    alpha: &[Alpha],
    gamma: &[Gamma],
    omega: &[OmegaElement],
    gaps: &[Gap],
) -> String {
    let raw = serde_json::json!({
        "alpha": alpha,
        "gamma": gamma,
        "omega": omega,
        "gaps": gaps,
    });
    let canonical = canonicalize_json(&raw);
    let bytes = serde_json::to_vec(&canonical).expect("canonical json serialization");
    let digest = Sha256::digest(&bytes);
    format!("sha256:{:x}", digest)
}

pub fn round4(v: f64) -> f64 {
    (v * 10_000.0).round() / 10_000.0
}

pub fn distill(
    alpha: &[Alpha],
    gamma: &[Gamma],
    omega: &[OmegaElement],
    gaps: &[Gap],
) -> DistillationResult {
    let mut primitives: HashSet<&str> = HashSet::new();
    for a in alpha {
        primitives.insert(a.id.as_str());
    }
    for g in gamma {
        primitives.insert(g.id.as_str());
    }

    let mut violations: Vec<String> = Vec::new();

    // CLOSURE — every ω element traces to α ∪ γ
    for e in omega {
        if e.composes.is_empty() {
            violations.push(format!("CLOSURE: {} has empty composes set", e.id));
            continue;
        }
        let unknown: Vec<&str> = e
            .composes
            .iter()
            .map(String::as_str)
            .filter(|c| !primitives.contains(c))
            .collect();
        if !unknown.is_empty() {
            violations.push(format!("CLOSURE: {} composes unknown {:?}", e.id, unknown));
        }
    }

    // PARTITION — no duplicate ids
    let mut seen: HashSet<&str> = HashSet::new();
    for e in omega {
        if !seen.insert(e.id.as_str()) {
            violations.push(format!("PARTITION: duplicate id {}", e.id));
        }
    }

    // HONESTY — gap set must be non-empty, named, and every gap's blocks references an existing ω element
    if gaps.is_empty() {
        violations.push("HONESTY: gap set ∅ is empty (must be non-empty and named)".to_string());
    }
    let built_ids: HashSet<&str> = omega
        .iter()
        .filter(|e| e.status == Status::Built)
        .map(|e| e.id.as_str())
        .collect();
    for g in gaps {
        if g.id.trim().is_empty() || g.description.trim().is_empty() {
            violations.push(format!("HONESTY: unnamed gap '{}'", g.id));
        }
        if built_ids.contains(g.id.as_str()) {
            violations.push(format!("HONESTY: gap {} collides with built element", g.id));
        }
        for b in &g.blocks {
            if !seen.contains(b.as_str()) {
                violations.push(format!("HONESTY: gap {} blocks unknown {}", g.id, b));
            }
        }
    }

    let closed = !violations.iter().any(|v| v.starts_with("CLOSURE"));
    let partitioned = !violations.iter().any(|v| v.starts_with("PARTITION"));
    let honest = !violations.iter().any(|v| v.starts_with("HONESTY"));

    let built_count = omega.iter().filter(|e| e.status == Status::Built).count();
    let designed_count = omega.iter().filter(|e| e.status == Status::Designed).count();
    let critical_gaps: Vec<String> = gaps
        .iter()
        .filter(|g| g.severity == "critical")
        .map(|g| g.id.clone())
        .collect();

    let total = built_count + designed_count;
    let confidence = if total > 0 {
        built_count as f64 / total as f64
    } else {
        0.0
    };

    let integrity_hash = compute_integrity_hash(alpha, gamma, omega, gaps);

    DistillationResult {
        closed,
        partitioned,
        honest,
        violations,
        built_count,
        designed_count,
        gap_count: gaps.len(),
        critical_gaps,
        confidence,
        integrity_hash,
    }
}
