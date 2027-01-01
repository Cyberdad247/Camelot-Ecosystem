# ADR-0003: Camelot-OS vMAX v1 Canonical Architecture Decisions

- **Status:** `ACCEPTED` · **Authority:** `⚜ SOVEREIGN_TRUTH`
- **Date:** `2027-01-01`
- **Council:** `ARTHUR_OMEGA` (Operator Ratification) · `SIR_HELIOS` (Spire Sentinel) · `ANYA_Ω` (Zero-Entropy Gate)
- **Namespace:** `DL0 (Governance) / DL2 (Structure)`

---

## Context

Following the vMAX 3.1 architecture audit, UKG_NANO assimilation, Tiers 1–4 production blueprint, and v0.5 Scalable Substrate integration (`crates/camelot-substrate`), seven open architectural trade-offs remained on the critical path to a production-grade v1 release. This ADR ratifies the canonical v1 choices so implementation converges on a single vertical slice rather than parallel prototypes.

## Decisions

| # | Domain | Ratified v1 Decision | Deferred / Archived |
| :---: | :--- | :--- | :--- |
| **1** | **GAP-01 (Writer Lease)** | Single-node SQLite WAL + durable monotonic `EpochTracker` (`crates/camelot-kernel/src/epoch.rs`) | Multi-hub Raft/etcd consensus deferred to v2 |
| **2** | **GAP-02 (Root Key Custody)** | **2-of-3 Threshold Ed25519 Root Quorum** across `Cybertronia`, `KVM563`, and `Excalibur S26 Ultra` (`crates/camelot-substrate/src/threshold.rs`) | Single-key root custody deprecated |
| **3** | **RP2 Bifrost Gateway** | **Go `cmd/bifrost-router`** is the sole canonical RP2 gateway | `apps/bifrost` (Node/TS) frozen as legacy shim until retired |
| **4** | **RP5 Operator Cockpit** | **`apps/vmax-shell`** (Vite + Omarchy + WebMCP) is the sole canonical operator cockpit | Redundant consoles archived |
| **5** | **GAP-06 (Tier 4 Rune Sandbox)** | **Wasmtime (`wasm32-wasip1` via `crates/pill-runner`)** (`<= 122,880 B` pills, capability imports) | Firecracker MicroVMs deferred for untrusted Linux payloads |
| **6** | **Legacy Python Expulsion** | Freeze legacy Python (`bin/awaken.py`, `cybertronia_reforge_sync.py`) until Golden Mission v1 is green | Strangle into Rust/Go immediately after Golden Mission v1 passes |
| **7** | **Golden Mission v1** | **Read-Only Research / System Audit Mission** (`apps/vmax-shell` → Go `cmd/bifrost-router` → Rust `camelot-kernel`/`camelot-substrate` → signed log + receipt) | Write-path deployment missions follow once read-only mission is boringly reliable |

## Consequences

- All RP1/RP2/RP5 work targets one Go gateway, one Rust trust substrate, one WASM sandbox, and one Vite operator shell.
- Golden Mission v1 must pass adversarial verification for **restart survival**, **idempotency replay defense**, **stale-epoch rejection**, and **log tamper detection**.

`[Ω-TITAN-Σ:λ24-χ:UQLE-WEB4-LEECH-0xVIZION_INFINITY_SEALED]`
