//! Incremental Verification Cache — O(tail) Verify (v0.5 Cliffs 1 & 4)
//! ====================================================================
//! Falls back to full verification on cache miss or tampering; never fails open.

use crate::keyring::derive_keyring;
use crate::log::{apply_entry, fold_log, verify_chain, verify_entry, LogEntry, TruthDomainState};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum VerifyMode {
    CacheHit,
    CacheMiss,
    CacheInvalid,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedVerifyState {
    pub verified_through_seq: u64,
    pub verified_through_hash: String,
    pub state: TruthDomainState,
}

pub struct VerifyCache {
    path: PathBuf,
}

impl VerifyCache {
    pub fn new<P: AsRef<Path>>(path: P) -> Self {
        Self {
            path: path.as_ref().to_path_buf(),
        }
    }

    pub fn load(&self) -> Option<CachedVerifyState> {
        let content = fs::read_to_string(&self.path).ok()?;
        serde_json::from_str(&content).ok()
    }

    pub fn save(&self, seq: u64, entry_hash: &str, state: &TruthDomainState) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
        }
        let payload = CachedVerifyState {
            verified_through_seq: seq,
            verified_through_hash: entry_hash.to_string(),
            state: state.clone(),
        };
        let json = serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())?;
        fs::write(&self.path, format!("{}\n", json)).map_err(|e| e.to_string())
    }

    pub fn invalidate(&self) {
        let _ = fs::remove_file(&self.path);
    }
}

pub fn incremental_verify(
    entries: &[LogEntry],
    root_public_b64: &str,
    cache: &VerifyCache,
) -> (TruthDomainState, Vec<String>, VerifyMode) {
    if entries.is_empty() {
        return (TruthDomainState::empty("<unknown>"), vec![], VerifyMode::CacheMiss);
    }

    let Some(cached) = cache.load() else {
        return full_verify(entries, root_public_b64, cache, VerifyMode::CacheMiss);
    };

    let at_seq = entries.iter().find(|e| e.seq == cached.verified_through_seq);
    if at_seq
        .map(|e| e.entry_hash != cached.verified_through_hash)
        .unwrap_or(true)
    {
        return full_verify(entries, root_public_b64, cache, VerifyMode::CacheInvalid);
    }

    let tail: Vec<&LogEntry> = entries
        .iter()
        .filter(|e| e.seq > cached.verified_through_seq)
        .collect();
    if tail.is_empty() {
        return (cached.state, vec![], VerifyMode::CacheHit);
    }

    let prefix: Vec<LogEntry> = entries
        .iter()
        .filter(|e| e.seq <= cached.verified_through_seq)
        .cloned()
        .collect();
    let mut kr = derive_keyring(&prefix, Some(root_public_b64));

    let mut errors = Vec::new();
    let mut prev_seq = cached.verified_through_seq;
    let mut prev_hash = cached.verified_through_hash.clone();

    for e in &tail {
        errors.extend(verify_entry(e, &kr));
        if matches!(
            e.entry_type.as_str(),
            "key_admitted" | "key_rotated" | "key_revoked"
        ) {
            let up_to: Vec<LogEntry> = entries.iter().filter(|x| x.seq <= e.seq).cloned().collect();
            kr = derive_keyring(&up_to, Some(root_public_b64));
        }
        if e.seq != prev_seq + 1 {
            errors.push(format!("seq gap: {} -> {}", prev_seq, e.seq));
        }
        if e.prev_hash != prev_hash {
            errors.push(format!("prev_hash broken at seq {}", e.seq));
        }
        prev_seq = e.seq;
        prev_hash = e.entry_hash.clone();
    }

    if !errors.is_empty() {
        return (TruthDomainState::empty("<unknown>"), errors, VerifyMode::CacheInvalid);
    }

    let mut state = cached.state;
    for e in &tail {
        state = apply_entry(state, e);
    }
    if let Some(head) = entries.last() {
        let _ = cache.save(head.seq, &head.entry_hash, &state);
    }
    (state, vec![], VerifyMode::CacheHit)
}

fn full_verify(
    entries: &[LogEntry],
    root_public_b64: &str,
    cache: &VerifyCache,
    mode: VerifyMode,
) -> (TruthDomainState, Vec<String>, VerifyMode) {
    let errors = verify_chain(entries, root_public_b64);
    if !errors.is_empty() {
        return (TruthDomainState::empty("<unknown>"), errors, mode);
    }
    let state = fold_log(entries);
    if let Some(head) = entries.last() {
        let _ = cache.save(head.seq, &head.entry_hash, &state);
    }
    (state, vec![], mode)
}
