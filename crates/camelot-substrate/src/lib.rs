//! Camelot-OS v0.5 Scalable Substrate (Native Pentad Rust)
//! =======================================================

pub mod golden_mission;
pub mod gossip;
pub mod keyring;
pub mod log;
pub mod segmented_store;
pub mod signer;
pub mod snapshot;
pub mod threshold;
pub mod verify_cache;

#[cfg(test)]
mod tests {
    use super::gossip::{binary_search_fork, compare_heads, local_head_announcement};
    use super::keyring::derive_keyring;
    use super::log::{fold_log, make_entry, verify_chain, GENESIS_PREV};
    use super::segmented_store::SegmentedFileLogStore;
    use super::signer::{Ed25519Private, Ed25519Public, SignerSet, PREFIX};
    use super::snapshot::{snapshot_from_state, verify_snapshot_against_log};
    use super::verify_cache::{incremental_verify, VerifyCache, VerifyMode};
    use serde_json::json;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn tmp_dir(label: &str) -> std::path::PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("camelot_substrate_{}_{}", label, nanos))
    }

    #[test]
    fn ed25519_sign_verify_and_unforgeable_verifier() {
        let s = Ed25519Private::from_seed([1u8; 32]);
        let v = Ed25519Public::from_b64(&s.public_b64()).expect("pub");
        let sig = s.sign(b"hello");
        assert!(sig.starts_with(PREFIX));
        assert!(v.verify(b"hello", &sig));
        assert!(!v.verify(b"goodbye", &sig));
        assert!(!v.verify(b"hello", &format!("{}{}", PREFIX, "AAAA")));
    }

    #[test]
    fn keyring_admission_rotation_and_revocation_from_log() {
        let root = Ed25519Private::from_seed([2u8; 32]);
        let writer_v1 = Ed25519Private::from_seed([3u8; 32]);
        let writer_v2 = Ed25519Private::from_seed([4u8; 32]);

        let mut signers = SignerSet::new();
        signers.add("authority-root-01", root.clone());
        signers.add("bridge-a", writer_v1.clone());

        let e0 = make_entry(
            0,
            GENESIS_PREV,
            "td-1",
            "genesis",
            1,
            "authority-root-01",
            json!({"epoch_id": "epoch-0001", "current_writer_bridge_id": "bridge-a"}),
            &signers,
            "2026-12-31T00:00:00Z",
        )
        .unwrap();
        let e1 = make_entry(
            1,
            &e0.entry_hash,
            "td-1",
            "key_admitted",
            1,
            "authority-root-01",
            json!({"bridge_id": "bridge-a", "public_key_b64": writer_v1.public_b64(), "role": "writer"}),
            &signers,
            "2026-12-31T00:00:01Z",
        )
        .unwrap();
        let e2 = make_entry(
            2,
            &e1.entry_hash,
            "td-1",
            "checkpoint",
            1,
            "bridge-a",
            json!({"checkpoint_hash": "sha256:1111"}),
            &signers,
            "2026-12-31T00:00:02Z",
        )
        .unwrap();
        let e3 = make_entry(
            3,
            &e2.entry_hash,
            "td-1",
            "key_rotated",
            1,
            "authority-root-01",
            json!({"bridge_id": "bridge-a", "public_key_b64": writer_v2.public_b64()}),
            &signers,
            "2026-12-31T00:00:03Z",
        )
        .unwrap();

        let entries = vec![e0, e1, e2, e3];
        assert!(verify_chain(&entries, &root.public_b64()).is_empty());

        let kr = derive_keyring(&entries, Some(&root.public_b64()));
        assert!(!kr.verify("bridge-a", b"x", &writer_v1.sign(b"x")));
        assert!(kr.verify("bridge-a", b"x", &writer_v2.sign(b"x")));

        let e4 = make_entry(
            4,
            &entries[3].entry_hash,
            "td-1",
            "key_revoked",
            1,
            "authority-root-01",
            json!({"bridge_id": "bridge-a"}),
            &signers,
            "2026-12-31T00:00:04Z",
        )
        .unwrap();
        let mut all = entries;
        all.push(e4);
        let kr_rev = derive_keyring(&all, Some(&root.public_b64()));
        assert!(!kr_rev.active_at("bridge-a", 100));
        assert!(!kr_rev.verify("bridge-a", b"x", &writer_v2.sign(b"x")));
    }

    #[test]
    fn snapshot_incremental_verify_segmented_store_and_gossip_fork() {
        let root = Ed25519Private::from_seed([5u8; 32]);
        let writer = Ed25519Private::from_seed([6u8; 32]);
        let mut signers = SignerSet::new();
        signers.add("authority-root-01", root.clone());
        signers.add("bridge-a", writer.clone());

        let dir = tmp_dir("seg");
        let mut store = SegmentedFileLogStore::open(&dir, 3).unwrap();
        let e0 = make_entry(
            0,
            GENESIS_PREV,
            "td-1",
            "genesis",
            1,
            "authority-root-01",
            json!({"epoch_id": "e1", "current_writer_bridge_id": "bridge-a"}),
            &signers,
            "2026-12-31T00:00:00Z",
        )
        .unwrap();
        store.append(&e0).unwrap();

        let e1 = make_entry(
            1,
            &e0.entry_hash,
            "td-1",
            "key_admitted",
            1,
            "authority-root-01",
            json!({"bridge_id": "bridge-a", "public_key_b64": writer.public_b64(), "role": "writer"}),
            &signers,
            "2026-12-31T00:00:01Z",
        )
        .unwrap();
        store.append(&e1).unwrap();

        for i in 2..7u64 {
            let prev = store.head().unwrap().unwrap();
            let e = make_entry(
                i,
                &prev.entry_hash,
                "td-1",
                "checkpoint",
                1,
                "bridge-a",
                json!({"checkpoint_hash": format!("sha256:cp{}", i)}),
                &signers,
                "2026-12-31T00:00:02Z",
            )
            .unwrap();
            store.append(&e).unwrap();
        }

        // Segmented store: 7 entries / segment_size 3 => 3 segments; range read [2..=5]
        assert_eq!(store.segment_count(), 3);
        let range = store.read_range(2, 5).unwrap();
        let seqs: Vec<u64> = range.iter().map(|e| e.seq).collect();
        assert_eq!(seqs, vec![2, 3, 4, 5]);

        // Snapshot anchor verification + tamper rejection
        let entries = store.read_all().unwrap();
        let state = fold_log(&entries);
        let snap = snapshot_from_state(&state);
        assert!(verify_snapshot_against_log(&snap, &entries).is_empty());

        let mut bad_snap = snap.clone();
        bad_snap.state.status = "revoked".to_string();
        assert!(!verify_snapshot_against_log(&bad_snap, &entries).is_empty());

        // Incremental verify: first call CacheMiss, second call CacheHit on new tail
        let cache = VerifyCache::new(dir.join("verify_cache.json"));
        let (_, errs1, mode1) = incremental_verify(&entries, &root.public_b64(), &cache);
        assert!(errs1.is_empty());
        assert_eq!(mode1, VerifyMode::CacheMiss);

        let prev = store.head().unwrap().unwrap();
        let e7 = make_entry(
            7,
            &prev.entry_hash,
            "td-1",
            "checkpoint",
            1,
            "bridge-a",
            json!({"checkpoint_hash": "sha256:cp7"}),
            &signers,
            "2026-12-31T00:00:07Z",
        )
        .unwrap();
        store.append(&e7).unwrap();
        let entries2 = store.read_all().unwrap();
        let (state2, errs2, mode2) = incremental_verify(&entries2, &root.public_b64(), &cache);
        assert!(errs2.is_empty());
        assert_eq!(mode2, VerifyMode::CacheHit);
        assert_eq!(state2.latest_checkpoint_hash.as_deref(), Some("sha256:cp7"));

        // Gossip O(log n) binary search fork localization
        let head_a = local_head_announcement(&entries2).unwrap();
        assert!(compare_heads(&head_a, &head_a));

        let div = binary_search_fork(
            |seq| entries2.get(seq as usize).map(|e| e.entry_hash.clone()),
            |seq| {
                if seq < 5 {
                    entries2.get(seq as usize).map(|e| e.entry_hash.clone())
                } else {
                    Some(format!("sha256:forked_{}", seq))
                }
            },
            7,
        );
        assert!(div.is_diverged);
        assert_eq!(div.fork_seq, Some(5));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
