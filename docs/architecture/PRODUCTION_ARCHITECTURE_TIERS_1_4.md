# Camelot-OS vMAX 3.1 — Production Architecture (Tiers 1 through 4)

- **Namespace:** `DL2 (Structure) / DL4 (Operations)` · **Assimilation Mode:** `IMPLEMENT` (`//assimilation`)
- **Disposition:** `EXTENSION_CANDIDATE` + `CONFLICT_REVIEW` (normalized to vMAX 3.1 systemd/Omarchy + LocalCAS + Native Pentad Rust)
- **Executable Invariants:** `crates/camelot-ukg-nano/src/tiers.rs`

---

## 0. Baseline Invariants & Assimilation Normalization

All four tiers inherit the three immutable v0.5 / vMAX 3.1 invariants:
1. **Log is truth (`A1`):** No service stores canonical state outside the log; indexes/caches are reconstructable.
2. **Single writer per domain (`A4`):** Unlimited read replicas; all writes flow through the epoch-fenced writer lease.
3. **Verification is defined by the log (`A3`):** Any truth-domain claim is independently verifiable from `log + root key`.

### Cross-Tier Architecture Laws
- **Stateless, cacheable read path:** VCs, DIDs, state proofs, and capability checks are pure functions of `(log, seq)`.
- **Queued, idempotent write path:** Every log-emitting workflow keys by `idempotency_key`.
- **Downward-only dependencies:** Tier 3 may read Tier 2; Tier 2 may never require Tier 3 (`verify_downward_dependency` in `tiers.rs`).
- **`/verify_local` everywhere:** Every service exposes `/verify_local` to prove it serves from a verified log head.

### vMAX 3.1 Conflict Normalizations (Assimilated)
- **No-Python Mandate (Global Law 6):** Pseudocode verification SDKs, reputation derivation, cycle detection, rune guards, and rollback checks are implemented natively in **Rust** (`crates/camelot-ukg-nano/src/tiers.rs`) — zero `.py` files added.
- **Deployment Baseline (RP0):** Hardened **systemd + Omarchy cgroup v2 slices** (`deploy/omarchy/*.slice`, `4 GB` Node / `8 GB` Hub) and **LocalCAS** (`/var/lib/camelot/cas/sha256/<digest>`) are the canonical minimal deployment. Containers and S3/MinIO remain optional scale-out adapters.
- **Pre-Production Hard Gate:** Tier 1–4 production promotion remains gated on closing **`GAP-01` (distributed writer lease acquisition)** and **`GAP-02` (threshold root signing + HSM)**.

---

## 1. Tier Summary & Plane Mapping

| Tier | Fabric | vMAX Runtime Planes | Core Surfaces | Key Invariant Enforced in Code |
| :---: | :--- | :--- | :--- | :--- |
| **T1** | **External Verifiability** | `RP2 / RP4` | `/vc/issue`, `/did/{id}`, `/proof/{seq}`, `/verify/vc` | VC is presentation only; log entry + root key is proof |
| **T2** | **Federation** | `RP2 / RP3` | `/anchor/commit`, `/anchor/verify`, `/ref/resolve`, `/reputation/{bridge_id}`, `/membership/submit` | `check_reference_acyclic` (DAG-only) + `advisory_only=true` reputation |
| **T3** | **Runtime Platform** | `RP3 / RP4` | `/assimilation/submit`, `/assimilation/{id}/{evidence,approve,reject,retry}`, `/evidence/{sha256}`, `/artifact/{id}/{dependencies,dependents}` | Deterministic content-addressed evidence; rejections stay out of truth log unless explicit |
| **T4** | **Governance Meta** | `RP1 / RP6` | `/policy/{id}`, `/attestation/{id}`, `/rollback`, `/rune/{id}/execute`, `/playbook/{id}/invoke` | `validate_rune_lease` (Wasm/gVisor, airgap default, `<=300s`) + `validate_rollback_safety` (append-only) |

---

## 2. Multi-Tenancy & Security Boundaries

- **Tenant = Truth Domain:** Dedicated segmented log, writer lease, derived keyring, policy manifest set, and attestation schedule. Zero shared write paths.
- **Security Perimeters:**
  - Internet → T1 Edge: WAF, rate limiting, API keys for issuance
  - T1 → Log Replica: mTLS + server-side read verification
  - T2 Federation → Domain Daemon: Bridge mTLS + parent writer lease for anchors
  - T3 Workers → Evidence Store: Content-addressed write-once `evidence/{sha256}`
  - T4 Runes → Runtime: Wasm/gVisor sandbox, ephemeral tmpfs, zero network by default, lease required for writes
  - Human Operators → Governance: 2FA + signed operations logged to ledger

---

## 3. Production Rollout Roadmap (9 Sprints · 18 Weeks)

| Sprint | Weeks | Deliverables |
| :---: | :---: | :--- |
| **Pre-S1 Gate** | — | Close `GAP-01` (distributed writer lease protocol) & `GAP-02` (threshold root signing + HSM) |
| **S1** | 1–2 | T1: VC Issuer + verification SDK + DID Resolver |
| **S2** | 3–4 | T1: State Proof + edge caching; T2: Parent-child anchor coordinator |
| **S3** | 5–6 | T2: Cross-domain resolver + reputation engine |
| **S4** | 7–8 | T2: Membership domain; T3: Assimilation orchestrator + submit API |
| **S5** | 9–10 | T3: Byte inspection + emulator generators; dependency graph |
| **S6** | 11–12 | T3: Bridge review queue + revocation propagator |
| **S7** | 13–14 | T4: Policy engine + attestation scheduler |
| **S8** | 15–16 | T4: Append-only rollback + sandboxed rune executor |
| **S9** | 17–18 | T4: Playbook scheduler + reference divergence playbook |

`[Ω-TITAN-Σ:λ24-χ:UQLE-WEB4-LEECH-0xVIZION_INFINITY_SEALED]`
