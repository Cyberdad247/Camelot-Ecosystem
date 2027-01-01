//! Signed Hash-Chained Log & Deterministic TruthDomainState Fold (v0.5)
//! ====================================================================

use crate::keyring::{derive_keyring, DerivedKeyring};
use crate::signer::SignerSet;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub const GENESIS_PREV: &str = "sha256:0000000000000000000000000000000000000000000000000000000000000000";

pub const ENTRY_TYPES: &[&str] = &[
    "genesis",
    "epoch_admitted",
    "checkpoint",
    "recovery_enter",
    "recovery_exit",
    "revoke",
    // v0.5 additions
    "key_admitted",
    "key_rotated",
    "key_revoked",
    "anchor",
    "writer_lease",
    "coordinator_lease",
    "session_opened",
    "session_resumed",
    "session_aborted",
];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LogEntry {
    pub seq: u64,
    pub prev_hash: String,
    pub truth_domain_id: String,
    pub entry_type: String,
    pub term: u64,
    pub signer_bridge_id: String,
    pub timestamp: String,
    pub payload: Value,
    pub entry_hash: String,
    pub signature: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TruthDomainState {
    pub truth_domain_id: String,
    pub status: String,
    pub epoch_id: String,
    pub term: u64,
    pub current_writer_bridge_id: String,
    #[serde(default)]
    pub current_coordinator_bridge_id: Option<String>,
    #[serde(default)]
    pub latest_checkpoint_hash: Option<String>,
    pub log_head_seq: u64,
    pub log_head_hash: String,
}

impl TruthDomainState {
    pub fn empty(truth_domain_id: &str) -> Self {
        Self {
            truth_domain_id: truth_domain_id.to_string(),
            status: "uninitialized".to_string(),
            epoch_id: String::new(),
            term: 0,
            current_writer_bridge_id: String::new(),
            current_coordinator_bridge_id: None,
            latest_checkpoint_hash: None,
            log_head_seq: 0,
            log_head_hash: GENESIS_PREV.to_string(),
        }
    }
}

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

pub fn sha256_canonical(value: &Value) -> String {
    let canonical = canonicalize_json(value);
    let bytes = serde_json::to_vec(&canonical).expect("canonical json serialization");
    format!("sha256:{:x}", Sha256::digest(&bytes))
}

pub fn compute_entry_hash(entry: &LogEntry) -> String {
    let body = serde_json::json!({
        "seq": entry.seq,
        "prev_hash": entry.prev_hash,
        "truth_domain_id": entry.truth_domain_id,
        "entry_type": entry.entry_type,
        "term": entry.term,
        "signer_bridge_id": entry.signer_bridge_id,
        "timestamp": entry.timestamp,
        "payload": entry.payload,
    });
    sha256_canonical(&body)
}

#[allow(clippy::too_many_arguments)]
pub fn make_entry(
    seq: u64,
    prev_hash: &str,
    truth_domain_id: &str,
    entry_type: &str,
    term: u64,
    signer_bridge_id: &str,
    payload: Value,
    signers: &SignerSet,
    timestamp: &str,
) -> Result<LogEntry, String> {
    if !ENTRY_TYPES.contains(&entry_type) {
        return Err(format!("unknown entry_type: {}", entry_type));
    }
    if (seq == 0) != (entry_type == "genesis") {
        return Err("seq 0 iff genesis".to_string());
    }

    let body = serde_json::json!({
        "seq": seq,
        "prev_hash": prev_hash,
        "truth_domain_id": truth_domain_id,
        "entry_type": entry_type,
        "term": term,
        "signer_bridge_id": signer_bridge_id,
        "timestamp": timestamp,
        "payload": payload,
    });
    let entry_hash = sha256_canonical(&body);
    let signature = signers.sign(signer_bridge_id, entry_hash.as_bytes())?;

    Ok(LogEntry {
        seq,
        prev_hash: prev_hash.to_string(),
        truth_domain_id: truth_domain_id.to_string(),
        entry_type: entry_type.to_string(),
        term,
        signer_bridge_id: signer_bridge_id.to_string(),
        timestamp: timestamp.to_string(),
        payload,
        entry_hash,
        signature,
    })
}

pub fn verify_entry(entry: &LogEntry, keyring: &DerivedKeyring) -> Vec<String> {
    let mut errors = Vec::new();
    if compute_entry_hash(entry) != entry.entry_hash {
        errors.push(format!("seq {}: entry_hash mismatch", entry.seq));
    }
    if !keyring.verify(
        &entry.signer_bridge_id,
        entry.entry_hash.as_bytes(),
        &entry.signature,
    ) {
        errors.push(format!(
            "seq {}: signature invalid for {}",
            entry.seq, entry.signer_bridge_id
        ));
    }
    errors
}

/// Hash-chain + per-entry Ed25519 signature verification with incrementally derived keyring.
pub fn verify_chain(entries: &[LogEntry], root_public_b64: &str) -> Vec<String> {
    let mut errors = Vec::new();
    if entries.is_empty() {
        return errors;
    }
    if entries[0].seq != 0 || entries[0].entry_type != "genesis" {
        errors.push("chain must start with genesis at seq 0".to_string());
    }

    let mut kr = derive_keyring(&[], Some(root_public_b64));
    for (i, e) in entries.iter().enumerate() {
        errors.extend(verify_entry(e, &kr));
        if matches!(
            e.entry_type.as_str(),
            "key_admitted" | "key_rotated" | "key_revoked"
        ) {
            kr = derive_keyring(&entries[..=i], Some(root_public_b64));
        }

        if i > 0 {
            let p = &entries[i - 1];
            if e.seq != p.seq + 1 {
                errors.push(format!("seq gap at {}: prev {}", e.seq, p.seq));
            }
            if e.prev_hash != p.entry_hash {
                errors.push(format!("prev_hash broken at seq {}", e.seq));
            }
        }
    }
    errors
}

pub fn apply_entry(mut state: TruthDomainState, e: &LogEntry) -> TruthDomainState {
    state.truth_domain_id = e.truth_domain_id.clone();
    state.log_head_seq = e.seq;
    state.log_head_hash = e.entry_hash.clone();
    if e.term > state.term {
        state.term = e.term;
    }

    match e.entry_type.as_str() {
        "genesis" => {
            state.status = "active".to_string();
            if let Some(eid) = e.payload.get("epoch_id").and_then(|v| v.as_str()) {
                state.epoch_id = eid.to_string();
            }
            if let Some(w) = e
                .payload
                .get("current_writer_bridge_id")
                .and_then(|v| v.as_str())
            {
                state.current_writer_bridge_id = w.to_string();
            }
        }
        "epoch_admitted" => {
            if let Some(eid) = e.payload.get("epoch_id").and_then(|v| v.as_str()) {
                state.epoch_id = eid.to_string();
            }
            if let Some(w) = e
                .payload
                .get("current_writer_bridge_id")
                .and_then(|v| v.as_str())
            {
                state.current_writer_bridge_id = w.to_string();
            }
        }
        "checkpoint" => {
            if let Some(h) = e.payload.get("checkpoint_hash").and_then(|v| v.as_str()) {
                state.latest_checkpoint_hash = Some(h.to_string());
            }
        }
        "writer_lease" => {
            if let Some(w) = e
                .payload
                .get("new_writer_bridge_id")
                .and_then(|v| v.as_str())
            {
                state.current_writer_bridge_id = w.to_string();
            }
        }
        "coordinator_lease" => {
            if let Some(c) = e
                .payload
                .get("coordinator_bridge_id")
                .and_then(|v| v.as_str())
            {
                state.current_coordinator_bridge_id = Some(c.to_string());
            }
        }
        "recovery_enter" => state.status = "recovery".to_string(),
        "recovery_exit" => state.status = "active".to_string(),
        "revoke" => state.status = "revoked".to_string(),
        _ => {}
    }

    state
}

pub fn fold_log(entries: &[LogEntry]) -> TruthDomainState {
    let domain = entries
        .first()
        .map(|e| e.truth_domain_id.as_str())
        .unwrap_or("<unknown>");
    let mut state = TruthDomainState::empty(domain);
    for e in entries {
        state = apply_entry(state, e);
    }
    state
}
