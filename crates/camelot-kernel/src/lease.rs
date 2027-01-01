//! MicroVM Execution Lease & vMAX 3.1 Canonical Capability Binding
//! ===============================================================
//! Aligns kernel lease enforcement with `packages/contracts/capability-lease.schema.json`:
//! binds `tenant_id`, `authority_epoch`, `manifest_hash`, `revoked`, and Ed25519 signature.

use ed25519_dalek::{Signer, SigningKey};
use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::signature::SignatureVerifier;

pub const CANONICAL_LEASE_SCHEMA_VERSION: &str = "camelot.vmax.capability_lease.v1";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ExecutionLease {
    pub schema_version: String,
    pub lease_id: String,
    pub tenant_id: String,
    pub target_knight: String,
    pub authority_epoch: u64,
    pub manifest_hash: String,
    pub capabilities: Vec<String>,
    pub issued_at_epoch_sec: u64,
    pub ttl_seconds: u64,
    pub revoked: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub signature: Option<Vec<u8>>,
}

impl ExecutionLease {
    pub fn new(
        lease_id: impl Into<String>,
        target_knight: impl Into<String>,
        capabilities: Vec<String>,
        ttl_seconds: u64,
    ) -> Self {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs();

        Self {
            schema_version: CANONICAL_LEASE_SCHEMA_VERSION.to_string(),
            lease_id: lease_id.into(),
            tenant_id: "sovereign-root".to_string(),
            target_knight: target_knight.into(),
            authority_epoch: 1,
            manifest_hash: "unbound-manifest".to_string(),
            capabilities,
            issued_at_epoch_sec: now,
            ttl_seconds,
            revoked: false,
            signature: None,
        }
    }

    /// Binds this lease to a canonical vMAX 3.1 tenant, monotonic epoch, and effect manifest hash.
    pub fn with_vmax_binding(
        mut self,
        tenant_id: impl Into<String>,
        authority_epoch: u64,
        manifest_hash: impl Into<String>,
    ) -> Self {
        self.tenant_id = tenant_id.into();
        self.authority_epoch = authority_epoch;
        self.manifest_hash = manifest_hash.into();
        self
    }

    /// Deterministic signing payload covering all authority-sensitive lease fields.
    pub fn canonical_payload(&self) -> Vec<u8> {
        let caps = self.capabilities.join(",");
        format!(
            "{}|{}|{}|{}|{}|{}|{}|{}|{}",
            self.schema_version,
            self.lease_id,
            self.tenant_id,
            self.target_knight,
            self.authority_epoch,
            self.manifest_hash,
            caps,
            self.issued_at_epoch_sec,
            self.ttl_seconds
        )
        .into_bytes()
    }

    pub fn sign(&mut self, signing_key: &SigningKey) {
        let sig = signing_key.sign(&self.canonical_payload());
        self.signature = Some(sig.to_bytes().to_vec());
    }

    pub fn verify_signature(&self, public_key_bytes: &[u8; 32]) -> bool {
        match self.signature.as_deref() {
            Some(sig_slice) => {
                if let Ok(sig) = <[u8; 64]>::try_from(sig_slice) {
                    SignatureVerifier::verify(public_key_bytes, &self.canonical_payload(), &sig)
                } else {
                    false
                }
            }
            None => false,
        }
    }

    pub fn revoke(&mut self) {
        self.revoked = true;
    }

    pub fn is_active(&self) -> bool {
        if self.revoked {
            return false;
        }
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs();
        now <= self.issued_at_epoch_sec + self.ttl_seconds
    }

    pub fn allows_action(&self, action: &str) -> bool {
        self.capabilities.iter().any(|c| c == action || c == "*")
    }

    /// Full vMAX 3.1 authorization check: active TTL, non-revoked, epoch fencing,
    /// bound manifest hash, and explicit capability match.
    pub fn is_authorized_for_epoch(&self, action: &str, current_epoch: u64) -> bool {
        self.is_active()
            && self.authority_epoch >= current_epoch
            && !self.manifest_hash.is_empty()
            && self.manifest_hash != "unbound-manifest"
            && self.allows_action(action)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lease_validity_and_permission() {
        let lease = ExecutionLease::new(
            "lease_codex_01",
            "SIR_CODEX",
            vec!["ast:write".into(), "kernel:boot".into()],
            3600,
        );

        assert!(lease.is_active());
        assert!(lease.allows_action("ast:write"));
        assert!(!lease.allows_action("root:kill"));
    }

    #[test]
    fn vmax_epoch_fencing_and_ed25519_signature() {
        let signing_key = SigningKey::from_bytes(&[11u8; 32]);
        let verifying_key = signing_key.verifying_key();

        let mut lease = ExecutionLease::new(
            "lease_vmax_01",
            "SIR_HELIOS",
            vec!["mission:read_only".into()],
            600,
        )
        .with_vmax_binding("tenant-camelot", 5, "sha256:abc123def456");

        lease.sign(&signing_key);

        assert!(lease.verify_signature(verifying_key.as_bytes()));
        assert!(lease.is_authorized_for_epoch("mission:read_only", 5));
        // Stale epoch rejection: current epoch advanced to 6
        assert!(!lease.is_authorized_for_epoch("mission:read_only", 6));

        // Revocation immediately invalidates lease
        lease.revoke();
        assert!(!lease.is_active());
        assert!(!lease.is_authorized_for_epoch("mission:read_only", 5));
    }
}
