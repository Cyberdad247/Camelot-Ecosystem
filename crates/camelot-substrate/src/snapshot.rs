//! Snapshot Anchors (v0.5 Cliff 1)
//! ===============================

use crate::log::{apply_entry, sha256_canonical, LogEntry, TruthDomainState};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Snapshot {
    pub truth_domain_id: String,
    pub seq: u64,
    pub entry_hash: String,
    pub state: TruthDomainState,
    pub snapshot_hash: String,
}

pub fn compute_snapshot_hash(
    truth_domain_id: &str,
    seq: u64,
    entry_hash: &str,
    state: &TruthDomainState,
) -> String {
    let body = serde_json::json!({
        "truth_domain_id": truth_domain_id,
        "seq": seq,
        "entry_hash": entry_hash,
        "state": state,
    });
    sha256_canonical(&body)
}

pub fn snapshot_from_state(state: &TruthDomainState) -> Snapshot {
    let snapshot_hash = compute_snapshot_hash(
        &state.truth_domain_id,
        state.log_head_seq,
        &state.log_head_hash,
        state,
    );
    Snapshot {
        truth_domain_id: state.truth_domain_id.clone(),
        seq: state.log_head_seq,
        entry_hash: state.log_head_hash.clone(),
        state: state.clone(),
        snapshot_hash,
    }
}

pub fn verify_snapshot_against_log(snapshot: &Snapshot, entries: &[LogEntry]) -> Vec<String> {
    let mut errors = Vec::new();
    let expected_hash = compute_snapshot_hash(
        &snapshot.truth_domain_id,
        snapshot.seq,
        &snapshot.entry_hash,
        &snapshot.state,
    );
    if expected_hash != snapshot.snapshot_hash {
        errors.push("snapshot hash mismatch".to_string());
    }

    let Some(at_seq) = entries.iter().find(|e| e.seq == snapshot.seq) else {
        errors.push(format!("no entry at snapshot seq {}", snapshot.seq));
        return errors;
    };
    if at_seq.entry_hash != snapshot.entry_hash {
        errors.push(format!(
            "entry_hash at seq {} does not match snapshot",
            snapshot.seq
        ));
    }

    let prefix: Vec<&LogEntry> = entries.iter().filter(|e| e.seq <= snapshot.seq).collect();
    let domain = prefix
        .first()
        .map(|e| e.truth_domain_id.as_str())
        .unwrap_or("<unknown>");
    let mut actual = TruthDomainState::empty(domain);
    for e in prefix {
        actual = apply_entry(actual, e);
    }
    if actual != snapshot.state {
        errors.push("snapshot state does not match fold of prefix".to_string());
    }
    errors
}

pub fn find_anchor_entry<'a>(
    entries: &'a [LogEntry],
    snapshot_hash: &str,
) -> Option<&'a LogEntry> {
    entries.iter().find(|e| {
        e.entry_type == "anchor"
            && e.payload
                .get("snapshot_hash")
                .and_then(|v| v.as_str())
                .map(|h| h == snapshot_hash)
                .unwrap_or(false)
    })
}
