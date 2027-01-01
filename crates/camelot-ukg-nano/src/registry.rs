//! Finalized Camelot-OS vMAX Surface Registry (5 α · 5 γ · 33 ω · 22 ∅)
//! =====================================================================
//! Assimilated via Camelot Assimilation Protocol v1 (Native Pentad Rust).

use crate::core::{Alpha, Gamma, Gap, OmegaElement, Status};

pub fn canonical_alpha() -> Vec<Alpha> {
    vec![
        Alpha::new(
            "A1",
            "LOG",
            "The log is truth: no source of state exists outside the log.",
            &[
                "crates/camelot-kernel/src/ledger.rs",
                "crates/camelot-journal/src/lib.rs",
            ],
        ),
        Alpha::new(
            "A2",
            "FOLD",
            "State is a fold: fold_log(entries) is deterministic and total.",
            &["crates/camelot-kernel/src/lib.rs"],
        ),
        Alpha::new(
            "A3",
            "VERIFY",
            "Verification is defined by the log: log + root key reproduce state.",
            &[
                "crates/camelot-kernel/src/signature.rs",
                "crates/camelot-vkg-crystal/src/main.rs",
            ],
        ),
        Alpha::new(
            "A4",
            "LEASE",
            "Single writer per domain: writer identity is epoch-scoped, term-fenced.",
            &[
                "crates/camelot-kernel/src/epoch.rs",
                "crates/camelot-kernel/src/lease.rs",
            ],
        ),
        Alpha::new(
            "A5",
            "NON-SOV",
            "Non-sovereign intake: external artifacts never gain sovereign authority.",
            &[
                "docs/architecture/CAMELOT-OS-vMAX-3.1-SOVEREIGN-ASSIMILATION-MASTER-SUITE.md",
                "crates/camelot-kernel/src/anya_gate.rs",
            ],
        ),
    ]
}

pub fn canonical_gamma() -> Vec<Gamma> {
    vec![
        Gamma::new("G1", "ENTRY", "Signed hash-chained entry — the atom of the log."),
        Gamma::new("G2", "EPOCH", "Epoch chain — writer identity scoped to chain."),
        Gamma::new("G3", "EVIDENCE", "Named, hashed artifact required for a transition."),
        Gamma::new("G4", "DERIVE", "Recompute any claim from log + root key."),
        Gamma::new("G5", "ANCHOR", "Commit one domain's state into another domain."),
    ]
}

pub fn canonical_omega() -> Vec<OmegaElement> {
    let mut omega = vec![
        // Tier 0 — built trust layer (17 elements, Native Pentad Rust v0.5 substrate)
        OmegaElement::new("B01", 0, "signed log", Status::Built, &["G1", "A1"], &["crates/camelot-substrate/src/log.rs"]),
        OmegaElement::new("B02", 0, "ed25519 signer", Status::Built, &["G1"], &["crates/camelot-substrate/src/signer.rs"]),
        OmegaElement::new("B03", 0, "derived keyring", Status::Built, &["G4", "G1"], &["crates/camelot-substrate/src/keyring.rs"]),
        OmegaElement::new("B04", 0, "state fold", Status::Built, &["A1", "A2"], &["crates/camelot-substrate/src/log.rs"]),
        OmegaElement::new("B05", 0, "semantic constraints SC-1..SC-11", Status::Built, &["G3", "A5"], &["crates/camelot-kernel/src/invariants.rs"]),
        OmegaElement::new("B06", 0, "epoch chain admission GP-A9/A10", Status::Built, &["G2", "A4"], &["crates/camelot-kernel/src/epoch.rs"]),
        OmegaElement::new("B07", 0, "snapshot anchors", Status::Built, &["A2", "G1", "G4"], &["crates/camelot-substrate/src/snapshot.rs"]),
        OmegaElement::new("B08", 0, "incremental verify cache", Status::Built, &["A3", "A2"], &["crates/camelot-substrate/src/verify_cache.rs"]),
        OmegaElement::new("B09", 0, "segmented log store", Status::Built, &["A1", "G1"], &["crates/camelot-substrate/src/segmented_store.rs"]),
        OmegaElement::new("B10", 0, "lifecycle state machine GP-A11", Status::Built, &["G3", "G1"], &["crates/camelot-supervisor/src/lib.rs"]),
        OmegaElement::new("B11", 0, "HTTP daemon (read path)", Status::Built, &["A3", "G4"], &["apps/bifrost/src/server.ts"]),
        OmegaElement::new("B12", 0, "gossip primitives (fork)", Status::Built, &["A3", "A1"], &["crates/camelot-substrate/src/gossip.rs"]),
        OmegaElement::new("B13", 0, "manifest schema", Status::Built, &["A5", "G3", "G1"], &["packages/contracts/effect-manifest.schema.json"]),
        OmegaElement::new("B14", 0, "epoch schema", Status::Built, &["A4", "G2"], &["packages/contracts/authority-epoch.schema.json"]),
        OmegaElement::new("B15", 0, "session schema", Status::Built, &["A5", "G3"], &["packages/contracts/workspace-event.schema.json"]),
        OmegaElement::new("B16", 0, "divergence-review schema", Status::Built, &["A5", "G3"], &["packages/contracts/gideon-verdict.schema.json"]),
        OmegaElement::new("B17", 0, "delivery-receipt schema", Status::Built, &["G3", "G1"], &["packages/contracts/receipt.schema.json"]),
    ];

    let designed = vec![
        // Tier 1 — external verifiability (4 elements)
        OmegaElement::new("D101", 1, "VC issuance from log", Status::Designed, &["A5", "G4"], &[]),
        OmegaElement::new("D102", 1, "DID documents from log", Status::Designed, &["G2", "G4"], &[]),
        OmegaElement::new("D103", 1, "capability leases", Status::Designed, &["A4", "G4"], &[]),
        OmegaElement::new("D104", 1, "portable state proofs", Status::Designed, &["A3", "G4"], &[]),
        // Tier 2 — federation (4 elements)
        OmegaElement::new("D201", 2, "parent-child anchors", Status::Designed, &["G5", "G1"], &[]),
        OmegaElement::new("D202", 2, "cross-domain references", Status::Designed, &["G5", "A3"], &[]),
        OmegaElement::new("D203", 2, "reputation engine", Status::Designed, &["G4", "G2"], &[]),
        OmegaElement::new("D204", 2, "federation membership domain", Status::Designed, &["A5", "G3", "G5"], &[]),
        // Tier 3 — runtime platform (4 elements)
        OmegaElement::new("D301", 3, "assimilation API (orchestrator)", Status::Designed, &["G3", "G1"], &[]),
        OmegaElement::new("D302", 3, "automatic evidence generators", Status::Designed, &["G3"], &[]),
        OmegaElement::new("D303", 3, "payload dependency graph", Status::Designed, &["G4", "G5"], &[]),
        OmegaElement::new("D304", 3, "revocation propagation", Status::Designed, &["G4", "G3"], &[]),
        // Tier 4 — governance meta (4 elements)
        OmegaElement::new("D401", 4, "compliance attestations", Status::Designed, &["G4", "G3"], &[]),
        OmegaElement::new("D402", 4, "rollback safety", Status::Designed, &["G1", "G3"], &[]),
        OmegaElement::new("D403", 4, "governance-as-runes", Status::Designed, &["A4", "G3", "G1"], &[]),
        OmegaElement::new("D404", 4, "incident playbooks", Status::Designed, &["G2", "G3", "G1"], &[]),
    ];

    omega.extend(designed);
    omega
}

pub fn canonical_gaps() -> Vec<Gap> {
    vec![
        Gap::new("GAP-01", "critical", "Writer lease acquisition protocol — distributed coordination under partition not designed.", &["B06"]),
        Gap::new("GAP-02", "critical", "Threshold root signing + HSM — single root key is total federation loss if compromised.", &[]),
        Gap::new("GAP-03", "high", "Daemon write path — /lifecycle/* returns 501.", &["B11"]),
        Gap::new("GAP-04", "high", "Daemon auth — no mTLS, no tokens, no rate limiting.", &["B11"]),
        Gap::new("GAP-05", "high", "Coordinator failover protocol not designed.", &[]),
        Gap::new("GAP-06", "high", "Rune sandbox threat model — gVisor/Wasm is an assertion, not an audit.", &["D403"]),
        Gap::new("GAP-07", "medium", "Gossip transport — algorithm exists, network layer does not.", &["B12"]),
        Gap::new("GAP-08", "medium", "Evidence generators — byte inspection and emulator are interface-only.", &["D302"]),
        Gap::new("GAP-09", "medium", "DWNLogStore — every method raises NotImplementedError.", &[]),
        Gap::new("GAP-10", "medium", "Migration path — v0.3 state file to v0.4/v0.5 log not designed.", &[]),
        Gap::new("GAP-11", "medium", "Entry-type versioning policy for old/new validator compatibility not designed.", &[]),
        Gap::new("GAP-12", "medium", "Partial replication — fold assumes full log, not specified for partial.", &["B04"]),
        Gap::new("GAP-13", "medium", "Bridge review bottleneck — human review is throughput ceiling.", &["D301"]),
        Gap::new("GAP-14", "medium", "Performance benchmarks — '100M entries' is unmeasured.", &[]),
        Gap::new("GAP-15", "medium", "Deployment artifacts — Kubernetes, Helm, Terraform absent (systemd/Omarchy native only).", &[]),
        Gap::new("GAP-16", "medium", "SLOs/RTOs/RPOs and disaster recovery — not specified.", &[]),
        Gap::new("GAP-17", "medium", "Unified threat model — individual surfaces only, no system analysis.", &[]),
        Gap::new("GAP-18", "medium", "Federation bootstrap ceremony — how does the first federation form?", &[]),
        Gap::new("GAP-19", "low", "Cross-domain cycle detection — designed in tier 2, not implemented.", &["D202"]),
        Gap::new("GAP-20", "low", "Reputation integration — designed, advisory, not wired into epoch admission.", &["D203"]),
        Gap::new("GAP-21", "low", "Data retention and deletion — log is append-only forever.", &[]),
        Gap::new("GAP-22", "low", "Compliance regime mapping — which policy satisfies which regulation.", &[]),
    ]
}
