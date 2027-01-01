//! Head-Hash Gossip & O(log n) Fork Localization (v0.5 Cliff 7)
//! =============================================================

use crate::log::LogEntry;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HeadAnnouncement {
    pub truth_domain_id: String,
    pub head_seq: u64,
    pub head_hash: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DivergenceResult {
    pub is_diverged: bool,
    pub fork_seq: Option<u64>,
    pub local_hash_at_fork: Option<String>,
    pub remote_hash_at_fork: Option<String>,
}

pub fn compare_heads(local: &HeadAnnouncement, remote: &HeadAnnouncement) -> bool {
    local.truth_domain_id == remote.truth_domain_id
        && local.head_seq == remote.head_seq
        && local.head_hash == remote.head_hash
}

/// Finds the first seq where two chains diverge in O(log n) hash lookups.
pub fn binary_search_fork<F, G>(
    get_local_hash: F,
    get_remote_hash: G,
    up_to_seq: u64,
) -> DivergenceResult
where
    F: Fn(u64) -> Option<String>,
    G: Fn(u64) -> Option<String>,
{
    let local_0 = get_local_hash(0);
    let remote_0 = get_remote_hash(0);
    if let (Some(l0), Some(r0)) = (&local_0, &remote_0) {
        if l0 != r0 {
            return DivergenceResult {
                is_diverged: true,
                fork_seq: Some(0),
                local_hash_at_fork: local_0,
                remote_hash_at_fork: remote_0,
            };
        }
    }

    let mut lo = 0u64;
    let mut hi = up_to_seq;
    while lo < hi {
        let mid = lo + (hi - lo).div_ceil(2);
        let lh = get_local_hash(mid);
        let rh = get_remote_hash(mid);
        if lh.is_some() && lh == rh {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }

    let fork_seq = lo + 1;
    if fork_seq > up_to_seq {
        return DivergenceResult {
            is_diverged: false,
            fork_seq: None,
            local_hash_at_fork: None,
            remote_hash_at_fork: None,
        };
    }

    DivergenceResult {
        is_diverged: true,
        fork_seq: Some(fork_seq),
        local_hash_at_fork: get_local_hash(fork_seq),
        remote_hash_at_fork: get_remote_hash(fork_seq),
    }
}

pub fn local_head_announcement(entries: &[LogEntry]) -> Result<HeadAnnouncement, String> {
    let head = entries
        .last()
        .ok_or_else(|| "empty log has no head".to_string())?;
    Ok(HeadAnnouncement {
        truth_domain_id: head.truth_domain_id.clone(),
        head_seq: head.seq,
        head_hash: head.entry_hash.clone(),
    })
}
