//! Camelot Sovereign MicroVM Kernel Entrypoint (vMAX 3.1 + Omarchy)
//! ==================================================================

use camelot_kernel::omarchy::{canonical_omarchy_slices, validate_slice_budget};
use camelot_kernel::{EpochTracker, ExecutionLease, KernelPolicy, Ledger};
use ed25519_dalek::SigningKey;
use std::time::Instant;
use tracing::{info, Level};
use tracing_subscriber::FmtSubscriber;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let boot_start = Instant::now();

    // Initialize High-Performance Telemetry
    let subscriber = FmtSubscriber::builder().with_max_level(Level::INFO).finish();
    let _ = tracing::subscriber::set_global_default(subscriber);

    info!("Booting CAMELOT-OS Kernel (vMAX 3.1 / v10001.0.0)...");

    // 1. Enforce Global Law 03 Policy & Omarchy cgroup v2 Slice Budget
    let policy = KernelPolicy::default();
    assert!(policy.validate_memory(4096), "Exceeded Global Law 03 memory boundary");
    let slices = canonical_omarchy_slices(false);
    assert!(
        validate_slice_budget(&slices, false),
        "Omarchy cgroup v2 slice budget exceeded Global Law 03 node ceiling"
    );

    // 2. Initialize Durable Monotonic Authority Epoch (persists across restarts)
    let epoch_db = std::env::var("CAMELOT_EPOCH_DB")
        .unwrap_or_else(|_| "/var/lib/camelot/epoch.db".to_string());
    let epoch_tracker = EpochTracker::open(&epoch_db, 1).unwrap_or_else(|_| {
        info!("State dir unavailable for epoch.db; falling back to local epoch_fallback.db");
        EpochTracker::open("epoch_fallback.db", 1).expect("fallback epoch.db")
    });
    let current_epoch = epoch_tracker.current();
    info!("Durable Kernel Authority Epoch: {}", current_epoch);

    // 3. Mint & Cryptographically Verify Canonical Genesis Capability Lease
    let signing_key = SigningKey::from_bytes(&[7u8; 32]);
    let verifying_key = signing_key.verifying_key();
    let mut lease = ExecutionLease::new(
        "lease_genesis_01",
        "MERLIN_OMEGA",
        vec!["kernel:boot".into()],
        86400,
    )
    .with_vmax_binding("sovereign-root", current_epoch, "sha256:genesis_manifest_v1");
    lease.sign(&signing_key);

    assert!(
        lease.verify_signature(verifying_key.as_bytes()),
        "Genesis lease Ed25519 signature invalid"
    );
    assert!(
        lease.is_authorized_for_epoch("kernel:boot", current_epoch),
        "Genesis lease rejected by epoch fencer"
    );

    // 4. Initialize Immutable Blake3 SQLite Ledger
    let db_path = std::env::var("CAMELOT_LEDGER_DB")
        .unwrap_or_else(|_| "/var/lib/camelot/ledger.db".to_string());
    let mut ledger = Ledger::new(&db_path).unwrap_or_else(|_| {
        info!("State dir unavailable for ledger.db; falling back to local ledger_fallback.db");
        Ledger::new("ledger_fallback.db").unwrap()
    });

    ledger.initialize()?;

    // 5. Write Genesis Boot Receipt
    let receipt_hash = ledger.write_receipt("system_boot", "MERLIN_OMEGA", "SUCCESS")?;
    info!(
        "Kernel initialized (epoch={}, slices={}). Genesis Receipt Hash: {}",
        current_epoch,
        slices.len(),
        receipt_hash
    );

    let boot_duration_ms = boot_start.elapsed().as_millis() as u64;
    info!(
        "Boot Sequence Completed in {}ms (Threshold: {}ms)",
        boot_duration_ms, policy.max_boot_time_ms
    );

    Ok(())
}
