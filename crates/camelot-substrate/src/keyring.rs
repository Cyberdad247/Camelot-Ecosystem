//! Keyring Derived by Folding `key_*` Log Entries (v0.5 Cliff 3)
//! ==============================================================
//! Only the authority root public key is out-of-band. Every bridge key admission,
//! rotation, and revocation is a signed log entry.

use crate::log::LogEntry;
use crate::signer::Ed25519Public;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyInfo {
    pub bridge_id: String,
    pub public_key_b64: String,
    pub admitted_seq: u64,
    pub role: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rotated_seq: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revoked_seq: Option<u64>,
}

#[derive(Default, Clone)]
pub struct DerivedKeyring {
    pub keys: BTreeMap<String, KeyInfo>,
    verifiers: BTreeMap<String, Ed25519Public>,
    pub root_verifier: Option<Ed25519Public>,
    pub root_bridge_id: String,
}

impl DerivedKeyring {
    pub fn new(root_public_b64: Option<&str>) -> Self {
        let root_verifier = root_public_b64.and_then(|b64| Ed25519Public::from_b64(b64).ok());
        Self {
            keys: BTreeMap::new(),
            verifiers: BTreeMap::new(),
            root_verifier,
            root_bridge_id: "authority-root-01".to_string(),
        }
    }

    pub fn add(&mut self, info: KeyInfo) {
        if let Ok(v) = Ed25519Public::from_b64(&info.public_key_b64) {
            self.verifiers.insert(info.bridge_id.clone(), v);
        }
        self.keys.insert(info.bridge_id.clone(), info);
    }

    pub fn rotate(&mut self, bridge_id: &str, new_public_b64: &str, seq: u64) {
        let Some(old) = self.keys.get(bridge_id).cloned() else {
            return;
        };
        self.add(KeyInfo {
            bridge_id: bridge_id.to_string(),
            public_key_b64: new_public_b64.to_string(),
            admitted_seq: old.admitted_seq,
            role: old.role,
            rotated_seq: Some(seq),
            revoked_seq: old.revoked_seq,
        });
    }

    pub fn revoke(&mut self, bridge_id: &str, seq: u64) {
        let Some(old) = self.keys.get(bridge_id).cloned() else {
            return;
        };
        self.keys.insert(
            bridge_id.to_string(),
            KeyInfo {
                bridge_id: old.bridge_id,
                public_key_b64: old.public_key_b64,
                admitted_seq: old.admitted_seq,
                role: old.role,
                rotated_seq: old.rotated_seq,
                revoked_seq: Some(seq),
            },
        );
    }

    pub fn verify(&self, bridge_id: &str, payload: &[u8], signature: &str) -> bool {
        if bridge_id == self.root_bridge_id {
            return self.verify_root(payload, signature);
        }
        let Some(info) = self.keys.get(bridge_id) else {
            return false;
        };
        if info.revoked_seq.is_some() {
            return false;
        }
        self.verifiers
            .get(bridge_id)
            .map(|v| v.verify(payload, signature))
            .unwrap_or(false)
    }

    pub fn verify_root(&self, payload: &[u8], signature: &str) -> bool {
        self.root_verifier
            .as_ref()
            .map(|v| v.verify(payload, signature))
            .unwrap_or(false)
    }

    pub fn active_at(&self, bridge_id: &str, at_seq: u64) -> bool {
        let Some(info) = self.keys.get(bridge_id) else {
            return false;
        };
        if at_seq < info.admitted_seq {
            return false;
        }
        if let Some(rev) = info.revoked_seq {
            if at_seq >= rev {
                return false;
            }
        }
        true
    }
}

pub fn derive_keyring(entries: &[LogEntry], root_public_b64: Option<&str>) -> DerivedKeyring {
    let mut kr = DerivedKeyring::new(root_public_b64);
    for e in entries {
        match e.entry_type.as_str() {
            "key_admitted" => {
                if let (Some(bid), Some(pk)) = (
                    e.payload.get("bridge_id").and_then(|v| v.as_str()),
                    e.payload.get("public_key_b64").and_then(|v| v.as_str()),
                ) {
                    let role = e
                        .payload
                        .get("role")
                        .and_then(|v| v.as_str())
                        .unwrap_or("writer");
                    kr.add(KeyInfo {
                        bridge_id: bid.to_string(),
                        public_key_b64: pk.to_string(),
                        admitted_seq: e.seq,
                        role: role.to_string(),
                        rotated_seq: None,
                        revoked_seq: None,
                    });
                }
            }
            "key_rotated" => {
                if let (Some(bid), Some(pk)) = (
                    e.payload.get("bridge_id").and_then(|v| v.as_str()),
                    e.payload.get("public_key_b64").and_then(|v| v.as_str()),
                ) {
                    kr.rotate(bid, pk, e.seq);
                }
            }
            "key_revoked" => {
                if let Some(bid) = e.payload.get("bridge_id").and_then(|v| v.as_str()) {
                    kr.revoke(bid, e.seq);
                }
            }
            _ => {}
        }
    }
    kr
}

pub fn keyring_at(
    entries: &[LogEntry],
    seq: u64,
    root_public_b64: Option<&str>,
) -> DerivedKeyring {
    let prefix: Vec<LogEntry> = entries.iter().filter(|e| e.seq <= seq).cloned().collect();
    derive_keyring(&prefix, root_public_b64)
}
