//! UKG_NANO Manifest Builder, Loader, Saver, and Diff Engine
//! ==========================================================

use crate::core::{Alpha, Gamma, Gap, OmegaElement};
use crate::distiller::{distill, round4, DistillationResult};
use crate::registry::{canonical_alpha, canonical_gamma, canonical_gaps, canonical_omega};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

pub const UKG_NANO_FORMAT: &str = "ukg_nano/v1";
pub const UKG_NANO_TARGET: &str = "camelot-os-vmax";
pub const DISTILLER_PROTOCOL: &str = "Alpha-Omega Distiller v1.0";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LossyDisclosure {
    pub lossless: bool,
    pub dropped: Vec<String>,
    pub expansion_pointer: String,
}

impl Default for LossyDisclosure {
    fn default() -> Self {
        Self {
            lossless: false,
            dropped: vec![
                "schema_detail: JSON Schema files and SC-1..SC-11 bodies (existence encoded only)".into(),
                "entry_type_inventory: 18 entry types collapsed into generator G1 ENTRY".into(),
                "implementation_detail: source code, tests, and file layouts".into(),
                "tier_rollouts: sprint plans, ordering, and ownership".into(),
                "audit_scoring_table: fine-grained scoring collapsed to verdict + named gaps".into(),
            ],
            expansion_pointer: "docs/architecture/CAMELOT-OS-vMAX-3.1-SOVEREIGN-ASSIMILATION-MASTER-SUITE.md".into(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IntegrityAttestation {
    pub artifact: String,
    pub protocol: String,
    pub closed: bool,
    pub labelled: bool,
    pub honest: bool,
    pub verifiable: bool,
    pub symbolect_seal: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ManifestSummary {
    pub built_count: usize,
    pub designed_count: usize,
    pub gap_count: usize,
    pub critical_gaps: Vec<String>,
    pub confidence: f64,
    pub closed: bool,
    pub partitioned: bool,
    pub honest: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UkgNanoManifest {
    pub format: String,
    pub target: String,
    pub alpha: Vec<Alpha>,
    pub gamma: Vec<Gamma>,
    pub omega: Vec<OmegaElement>,
    pub gaps: Vec<Gap>,
    pub summary: ManifestSummary,
    #[serde(default)]
    pub lossy_disclosure: LossyDisclosure,
    #[serde(default)]
    pub attestation: Option<IntegrityAttestation>,
    pub integrity_hash: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManifestDiff {
    pub prev_hash: String,
    pub next_hash: String,
    pub added_ids: Vec<String>,
    pub removed_ids: Vec<String>,
    pub changed_ids: Vec<String>,
}

pub fn build_manifest(
    alpha: Vec<Alpha>,
    gamma: Vec<Gamma>,
    omega: Vec<OmegaElement>,
    gaps: Vec<Gap>,
) -> (UkgNanoManifest, DistillationResult) {
    let result = distill(&alpha, &gamma, &omega, &gaps);
    let summary = ManifestSummary {
        built_count: result.built_count,
        designed_count: result.designed_count,
        gap_count: result.gap_count,
        critical_gaps: result.critical_gaps.clone(),
        confidence: round4(result.confidence),
        closed: result.closed,
        partitioned: result.partitioned,
        honest: result.honest,
    };
    let attestation = IntegrityAttestation {
        artifact: "UKG_NANO v1.0".to_string(),
        protocol: DISTILLER_PROTOCOL.to_string(),
        closed: result.closed,
        labelled: result.partitioned,
        honest: result.honest,
        verifiable: result.closed && result.partitioned && result.honest,
        symbolect_seal: format!(
            "|🧠⊗(⚡💬)⟩ ⟨Ω_ALPHA_OMEGA_DISTILLER:UKG_NANO_v1.0|{}⟩",
            &result.integrity_hash[..23.min(result.integrity_hash.len())]
        ),
    };
    let manifest = UkgNanoManifest {
        format: UKG_NANO_FORMAT.to_string(),
        target: UKG_NANO_TARGET.to_string(),
        alpha,
        gamma,
        omega,
        gaps,
        summary,
        lossy_disclosure: LossyDisclosure::default(),
        attestation: Some(attestation),
        integrity_hash: result.integrity_hash.clone(),
    };
    (manifest, result)
}

pub fn build_canonical_manifest() -> (UkgNanoManifest, DistillationResult) {
    build_manifest(
        canonical_alpha(),
        canonical_gamma(),
        canonical_omega(),
        canonical_gaps(),
    )
}

pub fn save_manifest<P: AsRef<Path>>(path: P, manifest: &UkgNanoManifest) -> Result<(), String> {
    if let Some(parent) = path.as_ref().parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| format!("mkdir failed: {}", e))?;
        }
    }
    let json = serde_json::to_string_pretty(manifest).map_err(|e| e.to_string())?;
    fs::write(path, format!("{}\n", json)).map_err(|e| e.to_string())
}

pub fn load_manifest<P: AsRef<Path>>(path: P) -> Result<UkgNanoManifest, String> {
    let content = fs::read_to_string(path).map_err(|e| e.to_string())?;
    serde_json::from_str(&content).map_err(|e| e.to_string())
}

fn index_entries(m: &UkgNanoManifest) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    for a in &m.alpha {
        map.insert(a.id.clone(), serde_json::to_string(a).unwrap_or_default());
    }
    for g in &m.gamma {
        map.insert(g.id.clone(), serde_json::to_string(g).unwrap_or_default());
    }
    for o in &m.omega {
        map.insert(o.id.clone(), serde_json::to_string(o).unwrap_or_default());
    }
    for gap in &m.gaps {
        map.insert(gap.id.clone(), serde_json::to_string(gap).unwrap_or_default());
    }
    map
}

pub fn diff_manifests(prev: &UkgNanoManifest, next: &UkgNanoManifest) -> ManifestDiff {
    let prev_map = index_entries(prev);
    let next_map = index_entries(next);

    let prev_keys: BTreeSet<&String> = prev_map.keys().collect();
    let next_keys: BTreeSet<&String> = next_map.keys().collect();

    let added_ids: Vec<String> = next_keys
        .difference(&prev_keys)
        .map(|k| (*k).clone())
        .collect();
    let removed_ids: Vec<String> = prev_keys
        .difference(&next_keys)
        .map(|k| (*k).clone())
        .collect();
    let changed_ids: Vec<String> = prev_keys
        .intersection(&next_keys)
        .filter(|k| prev_map.get(**k) != next_map.get(**k))
        .map(|k| (*k).clone())
        .collect();

    ManifestDiff {
        prev_hash: prev.integrity_hash.clone(),
        next_hash: next.integrity_hash.clone(),
        added_ids,
        removed_ids,
        changed_ids,
    }
}
