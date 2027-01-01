//! 2-of-3 Threshold Root Quorum Ceremony (GAP-02 · ADR-0003)
//! =========================================================
//! Eliminates single-root-key SPOF across the 3-node Camelot Trine:
//!   - Cybertronia (Laptop Orchestrator)
//!   - KVM563 (Sovereign VPS Hub)
//!   - Excalibur S26 Ultra (Mobile Sentinel)
//!
//! Any 2 distinct quorum members must co-sign root-authority payloads
//! (`key_admitted`, `key_rotated`, `key_revoked`). Duplicate signers,
//! unknown signers, or <2 valid signatures are rejected.

use crate::signer::{Ed25519Private, Ed25519Public};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuorumSignature {
    pub guardian_id: String,
    pub signature: String,
}

#[derive(Debug, Clone)]
pub struct RootQuorum {
    pub threshold: usize,
    pub guardians: BTreeMap<String, Ed25519Public>,
}

impl RootQuorum {
    /// Constructs an M-of-N Ed25519 guardian quorum (canonical v1: 2-of-3).
    pub fn new(
        threshold: usize,
        guardian_pubkeys: BTreeMap<String, String>,
    ) -> Result<Self, String> {
        if threshold == 0 || threshold > guardian_pubkeys.len() {
            return Err(format!(
                "invalid threshold {} for {} guardians",
                threshold,
                guardian_pubkeys.len()
            ));
        }
        let mut guardians = BTreeMap::new();
        for (id, b64) in guardian_pubkeys {
            let pubkey = Ed25519Public::from_b64(&b64)?;
            guardians.insert(id, pubkey);
        }
        Ok(Self {
            threshold,
            guardians,
        })
    }

    /// Produces a guardian signature share for a root-authority payload.
    pub fn sign_share(
        guardian_id: &str,
        private_key: &Ed25519Private,
        payload: &[u8],
    ) -> QuorumSignature {
        QuorumSignature {
            guardian_id: guardian_id.to_string(),
            signature: private_key.sign(payload),
        }
    }

    /// Verifies that at least `threshold` distinct registered guardians validly signed `payload`.
    pub fn verify_quorum(&self, payload: &[u8], shares: &[QuorumSignature]) -> Result<(), String> {
        let mut valid_signers: BTreeSet<&str> = BTreeSet::new();

        for share in shares {
            let Some(pubkey) = self.guardians.get(&share.guardian_id) else {
                return Err(format!("unknown quorum guardian: {}", share.guardian_id));
            };
            if !valid_signers.insert(share.guardian_id.as_str()) {
                return Err(format!(
                    "duplicate quorum signature from guardian: {}",
                    share.guardian_id
                ));
            }
            if !pubkey.verify(payload, &share.signature) {
                return Err(format!(
                    "invalid Ed25519 signature from guardian: {}",
                    share.guardian_id
                ));
            }
        }

        if valid_signers.len() < self.threshold {
            return Err(format!(
                "insufficient root quorum: got {} valid shares, require {}",
                valid_signers.len(),
                self.threshold
            ));
        }

        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn two_of_three_trine_quorum_accepts_any_two_and_rejects_one_or_duplicate() {
        let cybertronia = Ed25519Private::from_seed([10u8; 32]);
        let kvm563 = Ed25519Private::from_seed([20u8; 32]);
        let excalibur = Ed25519Private::from_seed([30u8; 32]);
        let rogue = Ed25519Private::from_seed([99u8; 32]);

        let mut map = BTreeMap::new();
        map.insert("cybertronia".into(), cybertronia.public_b64());
        map.insert("kvm563".into(), kvm563.public_b64());
        map.insert("excalibur-s26".into(), excalibur.public_b64());

        let quorum = RootQuorum::new(2, map).expect("valid 2-of-3 quorum");
        let payload = b"key_admitted:bridge-a:epoch=1";

        let s_cyb = RootQuorum::sign_share("cybertronia", &cybertronia, payload);
        let s_kvm = RootQuorum::sign_share("kvm563", &kvm563, payload);
        let s_exc = RootQuorum::sign_share("excalibur-s26", &excalibur, payload);

        // Any 2 distinct valid guardians pass
        assert!(quorum.verify_quorum(payload, &[s_cyb.clone(), s_kvm.clone()]).is_ok());
        assert!(quorum.verify_quorum(payload, &[s_kvm.clone(), s_exc.clone()]).is_ok());

        // Single share fails
        assert!(quorum.verify_quorum(payload, &[s_cyb.clone()]).is_err());

        // Duplicate signer fails
        assert!(quorum.verify_quorum(payload, &[s_cyb.clone(), s_cyb.clone()]).is_err());

        // Forged/rogue signature fails
        let forged = RootQuorum::sign_share("cybertronia", &rogue, payload);
        assert!(quorum.verify_quorum(payload, &[forged, s_exc]).is_err());
    }
}
