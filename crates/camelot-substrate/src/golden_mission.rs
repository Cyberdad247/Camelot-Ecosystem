//! Golden Mission v1 — Read-Only Research / System Audit Vertical Slice
//! ====================================================================
//! Per vMAX 3.1 §71 and ADR-0003:
//!   Proposal -> Epoch Fence -> Signed Lease -> Idempotency Guard
//!   -> Bounded Read-Only Audit -> Signed Segmented Log Entry
//!   -> Incremental O(tail) Verify -> Immutable Receipt
//!
//! Proven against:
//!   1. Process restart (reopened from disk)
//!   2. Replay attack (duplicate idempotency_key rejected)
//!   3. Stale authority epoch (lease from older epoch rejected)
//!   4. On-disk log tampering (VerifyCache invalidated & error surfaced)

use crate::log::{make_entry, sha256_canonical, TruthDomainState, GENESIS_PREV};
use crate::segmented_store::SegmentedFileLogStore;
use crate::signer::{Ed25519Private, SignerSet};
use crate::verify_cache::{incremental_verify, VerifyCache, VerifyMode};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GoldenMissionProposal {
    pub idempotency_key: String,
    pub tenant_id: String,
    pub actor_id: String,
    pub lease_epoch: u64,
    pub manifest_hash: String,
    pub audit_target: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GoldenMissionReceipt {
    pub receipt_hash: String,
    pub idempotency_key: String,
    pub authority_epoch: u64,
    pub log_seq: u64,
    pub log_entry_hash: String,
    pub verify_mode: VerifyMode,
    pub status: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct EngineMeta {
    authority_epoch: u64,
    seen_idempotency_keys: BTreeSet<String>,
}

pub struct GoldenMissionEngine {
    root_dir: PathBuf,
    store: SegmentedFileLogStore,
    cache: VerifyCache,
    root_public_b64: String,
    signers: SignerSet,
    meta: EngineMeta,
}

impl GoldenMissionEngine {
    pub fn open<P: AsRef<Path>>(
        root_dir: P,
        root_key: Ed25519Private,
        writer_key: Ed25519Private,
    ) -> Result<Self, String> {
        let dir = root_dir.as_ref().to_path_buf();
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

        let mut store = SegmentedFileLogStore::open(dir.join("log"), 1000)?;
        let cache = VerifyCache::new(dir.join("verify_cache.json"));
        let root_public_b64 = root_key.public_b64();

        let mut signers = SignerSet::new();
        signers.add("authority-root-01", root_key);
        signers.add("bridge-a", writer_key.clone());

        let meta_path = dir.join("engine_meta.json");
        let meta: EngineMeta = if meta_path.exists() {
            let raw = fs::read_to_string(&meta_path).map_err(|e| e.to_string())?;
            serde_json::from_str(&raw).map_err(|e| e.to_string())?
        } else {
            EngineMeta {
                authority_epoch: 1,
                seen_idempotency_keys: BTreeSet::new(),
            }
        };

        // Bootstrap genesis + bridge-a key admission on brand-new store
        if store.head()?.is_none() {
            let e0 = make_entry(
                0,
                GENESIS_PREV,
                "td-golden-v1",
                "genesis",
                meta.authority_epoch,
                "authority-root-01",
                json!({"epoch_id": "epoch-0001", "current_writer_bridge_id": "bridge-a"}),
                &signers,
                "2027-01-01T00:00:00Z",
            )?;
            store.append(&e0)?;

            let e1 = make_entry(
                1,
                &e0.entry_hash,
                "td-golden-v1",
                "key_admitted",
                meta.authority_epoch,
                "authority-root-01",
                json!({
                    "bridge_id": "bridge-a",
                    "public_key_b64": writer_key.public_b64(),
                    "role": "writer"
                }),
                &signers,
                "2027-01-01T00:00:01Z",
            )?;
            store.append(&e1)?;
        }

        let engine = Self {
            root_dir: dir,
            store,
            cache,
            root_public_b64,
            signers,
            meta,
        };
        engine.save_meta()?;
        Ok(engine)
    }

    fn save_meta(&self) -> Result<(), String> {
        let json = serde_json::to_string_pretty(&self.meta).map_err(|e| e.to_string())?;
        fs::write(self.root_dir.join("engine_meta.json"), format!("{}\n", json))
            .map_err(|e| e.to_string())
    }

    pub fn current_epoch(&self) -> u64 {
        self.meta.authority_epoch
    }

    pub fn advance_epoch(&mut self) -> Result<u64, String> {
        self.meta.authority_epoch += 1;
        self.save_meta()?;
        Ok(self.meta.authority_epoch)
    }

    pub fn verify_local(&self) -> Result<(TruthDomainState, VerifyMode), String> {
        let entries = self.store.read_all()?;
        let (state, errors, mode) = incremental_verify(&entries, &self.root_public_b64, &self.cache);
        if !errors.is_empty() {
            return Err(format!("VERIFY_LOCAL_FAILED: {}", errors.join("; ")));
        }
        Ok((state, mode))
    }

    pub fn execute_read_only_audit(
        &mut self,
        proposal: &GoldenMissionProposal,
    ) -> Result<GoldenMissionReceipt, String> {
        // 1. Epoch fencing: reject stale leases
        if proposal.lease_epoch < self.meta.authority_epoch {
            return Err(format!(
                "STALE_EPOCH: lease_epoch {} < current authority_epoch {}",
                proposal.lease_epoch, self.meta.authority_epoch
            ));
        }

        // 2. Manifest binding check
        if proposal.manifest_hash.trim().is_empty() {
            return Err("UNBOUND_MANIFEST: manifest_hash required".into());
        }

        // 3. Durable idempotency / replay defense
        if self
            .meta
            .seen_idempotency_keys
            .contains(&proposal.idempotency_key)
        {
            return Err(format!(
                "REPLAY_REJECTED: duplicate idempotency_key '{}'",
                proposal.idempotency_key
            ));
        }

        // 4. Verify current log before appending
        let (_, _) = self.verify_local()?;

        // 5. Append signed read-only audit checkpoint to segmented log
        let head = self
            .store
            .head()?
            .ok_or_else(|| "missing genesis head".to_string())?;
        let checkpoint_hash = sha256_canonical(&json!({
            "idempotency_key": proposal.idempotency_key,
            "tenant_id": proposal.tenant_id,
            "actor_id": proposal.actor_id,
            "manifest_hash": proposal.manifest_hash,
            "audit_target": proposal.audit_target,
            "mode": "read_only_audit",
        }));

        let entry = make_entry(
            head.seq + 1,
            &head.entry_hash,
            "td-golden-v1",
            "checkpoint",
            self.meta.authority_epoch,
            "bridge-a",
            json!({
                "checkpoint_hash": checkpoint_hash,
                "idempotency_key": proposal.idempotency_key,
                "audit_target": proposal.audit_target,
            }),
            &self.signers,
            "2027-01-01T00:01:00Z",
        )?;
        self.store.append(&entry)?;

        // 6. Record idempotency key durably
        self.meta
            .seen_idempotency_keys
            .insert(proposal.idempotency_key.clone());
        self.save_meta()?;

        // 7. Re-verify via incremental O(tail) cache
        let (_, mode) = self.verify_local()?;

        let receipt_hash = sha256_canonical(&json!({
            "idempotency_key": proposal.idempotency_key,
            "authority_epoch": self.meta.authority_epoch,
            "log_seq": entry.seq,
            "log_entry_hash": entry.entry_hash,
        }));

        Ok(GoldenMissionReceipt {
            receipt_hash,
            idempotency_key: proposal.idempotency_key.clone(),
            authority_epoch: self.meta.authority_epoch,
            log_seq: entry.seq,
            log_entry_hash: entry.entry_hash,
            verify_mode: mode,
            status: "VERIFIED_RECEIPT".to_string(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn tmp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("camelot_golden_{}_{}", label, nanos))
    }

    #[test]
    fn golden_mission_survives_restart_blocks_replay_stale_epoch_and_tamper() {
        let dir = tmp_dir("adversarial");
        let root = Ed25519Private::from_seed([77u8; 32]);
        let writer = Ed25519Private::from_seed([88u8; 32]);

        let p1 = GoldenMissionProposal {
            idempotency_key: "gm-audit-001".into(),
            tenant_id: "tenant-camelot".into(),
            actor_id: "SIR_HELIOS".into(),
            lease_epoch: 1,
            manifest_hash: "sha256:manifest001".into(),
            audit_target: "ukg_nano_manifest".into(),
        };

        // Run 1: Execute Golden Mission and obtain verified receipt
        {
            let mut engine = GoldenMissionEngine::open(&dir, root.clone(), writer.clone()).unwrap();
            let receipt = engine.execute_read_only_audit(&p1).unwrap();
            assert_eq!(receipt.status, "VERIFIED_RECEIPT");
            assert_eq!(receipt.log_seq, 2);

            // Adversarial check 1: Replay same idempotency_key -> rejected
            let replay = engine.execute_read_only_audit(&p1);
            assert!(replay.is_err());
            assert!(replay.unwrap_err().contains("REPLAY_REJECTED"));

            // Advance authority epoch to 2
            assert_eq!(engine.advance_epoch().unwrap(), 2);
        }

        // Adversarial check 2: Simulate restart -> reopen from disk
        {
            let mut reopened =
                GoldenMissionEngine::open(&dir, root.clone(), writer.clone()).unwrap();
            assert_eq!(reopened.current_epoch(), 2);

            // Local verify after restart hits cache cleanly
            let (state, mode) = reopened.verify_local().unwrap();
            assert_eq!(state.log_head_seq, 2);
            assert_eq!(mode, VerifyMode::CacheHit);

            // Replay across restart still rejected
            assert!(reopened.execute_read_only_audit(&p1).is_err());

            // Adversarial check 3: Stale epoch (lease_epoch=1 < current=2) rejected
            let stale = GoldenMissionProposal {
                idempotency_key: "gm-audit-002".into(),
                lease_epoch: 1,
                ..p1.clone()
            };
            let stale_err = reopened.execute_read_only_audit(&stale).unwrap_err();
            assert!(stale_err.contains("STALE_EPOCH"));

            // Fresh epoch (lease_epoch=2) succeeds with O(tail) CacheHit
            let fresh = GoldenMissionProposal {
                idempotency_key: "gm-audit-002".into(),
                lease_epoch: 2,
                ..p1.clone()
            };
            let r2 = reopened.execute_read_only_audit(&fresh).unwrap();
            assert_eq!(r2.log_seq, 3);
            assert_eq!(r2.verify_mode, VerifyMode::CacheHit);

            // Adversarial check 4: On-disk tampering fails verification (never fails open)
            let seg0 = dir.join("log").join("seg-0000.jsonl");
            let raw = fs::read_to_string(&seg0).unwrap();
            let tampered = raw.replace("ukg_nano_manifest", "tampered_target");
            fs::write(&seg0, tampered).unwrap();
            reopened.cache.invalidate();

            let tamper_err = reopened.verify_local();
            assert!(tamper_err.is_err());
        }

        let _ = fs::remove_dir_all(&dir);
    }
}
