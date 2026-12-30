# World Tree CloudBrain Optimization & Living Camelot-OS Autonomous Notebook System — Design Spec

**Date:** 2026-12-29  
**Authors:** SIR_HELIOS ⊕ ANYA_Ω ⊕ MERLIN_Ω (Circle of Archmages) ⊕ LADY_MNEMOSYNE  
**Status:** Approved for Implementation (Approach A + Clean at 50 Sources + CloudBrain-Wide Likewise Merge + NotebookLM UI Verification)  
**Target Subsystem:** `apps/bifrost/src/worldtree/` + `apps/bifrost/src/server.ts`  
**WorldTree Root UUID:** `a0a4bfb9-e847-4c38-be39-7aee398f0795`

---

## 1. Purpose & Architectural Goals

Transform Camelot-OS's 321-notebook World Tree CloudBrain into a self-optimizing **Living Notebook System** integrated directly into Bifrost Gateway (`apps/bifrost`), governed by **Anya (`ANYA_Ω`)**, **Merlin (`MERLIN_Ω`) + Circle of Archmages**, and **Lady Mnemosyne (`LADY_MNEMOSYNE`)**.

### Core Objectives
1. **Remediate the 5 Audited World Tree Gaps**:
   - Hybrid Tier 3 + Tier 4 query synthesis (`forceTier4` / `mode: 'hybrid'`) so local Tier 3 notes never mask deeper Tier 4 NotebookLM synthesis.
   - Root tissue rollup (`WORLD_TREE` `world_tree_tissue.json`) consolidating recent verified Knight milestones and flagging legacy `.py` drift.
   - Manifest-wide audit (`NOTEBOOK_MANIFEST.json`, 321 notebooks) detecting root UUID overloading (`a0a4bfb9-...`) and stale `last_seen_live` timestamps.
2. **Clean at 50 Sources (`DEFAULT_CLEAN_SOURCE_THRESHOLD = 50`)**:
   - Any Living Notebook reaching `>= 50` sources triggers autonomous Lady Mnemosyne 5-Tier Signal Grading (`S/A/B/C/D`), SHA-256 deduplication, off-Northstar drift tagging, and Merlin TOON Distillation Crystal (`💎 [νKG_CRYSTAL]`) compaction.
3. **Autonomous Northstar Mitosis**:
   - When sources expand past a notebook's Northstar goal (sustained drift `alignmentScore < 0.35` with `>= 15` clustered off-Northstar sources) or post-clean capacity pressure reaches `>= 225` (warning) / `>= 255` (hard mitosis) of the 300-source NotebookLM Pro ceiling, Merlin generates a split proposal (parent + child sub-hub).
4. **CloudBrain-Wide Likewise Notebook Consolidation (Merge Engine)**:
   - Scans all 321 notebooks in `NOTEBOOK_MANIFEST.json` to identify **likewise / overlapping notebooks** (exact normalized title match, high domain-tag Jaccard similarity `>= 0.55`, or redundant non-master sister notebooks sharing `knight_id` / `category` whose combined `sources_live <= 250`).
   - Proposes consolidating sister notebooks into the canonical master hub (`absorbed_notebooks`), maximizing Pro 300-source density while eliminating fragmentation.
5. **Tiered Autonomy & Anya L7 Iron Gate**:
   - **Autonomous Local (Tier 1–3)**: SHA-256 dedupe (`<= 10` items), 5-tier grading, Merlin TOON Crystal compaction in Tier 3 VFS, root tissue rollup, and L1/Go sidecar invalidation.
   - **HITL-Gated (`PENDING_HITL`)**: Pruning `> 10` sources, creating/deleting Tier 4 NotebookLM hubs (Mitosis), detaching overloaded Knights from `a0a4bfb9`, or merging/archiving Tier 4 likewise notebooks.
6. **NotebookLM UI & Live Verification**:
   - Verifies post-optimization state against live NotebookLM telemetry/UI (`sources_live`, crystal note presence, `absorbed_notebooks`, `last_seen_live`) via `POST /v1/worldtree/optimizer/verify` and live browser/MCP verification.

---

## 2. Global Constraints (Non-Negotiable)

- **Global Law 3 (RAM Ceiling):** Node RAM strictly `<= 4096 MB`; Server RAM `<= 8192 MB`. All in-memory caches and proposal buffers MUST be bounded (L1 LRU `<= 256` entries / `<= 64 KiB` per entry; proposal ring buffer `<= 128` items).
- **Global Law 6 (Native Pentad + Vulkan, Hard No-Python Ban):** **0 new `.py` files repo-wide**. All new code MUST be TypeScript inside `apps/bifrost/src/worldtree/` (or Go/Rust for sidecars).
- **SIR_GHOST Air-Gap Law:** Any payload matching secret patterns (`secret|api_key|token|password|private_key|bearer`) or `dataClassification: 'confidential' | 'restricted'` MUST be blocked from Tier 4 cloud egress and quarantined locally.
- **Path-Traversal Safety:** All VFS knight/tissue paths MUST be sanitized (`/^[a-z0-9_-]{1,64}$/i`) and verified inside `openNotebookDir`.
- **Atomic VFS Writes:** Tissue/manifest writes MUST use temp file + `fs.renameSync`.
- **No Unauthenticated Mutations:** All optimizer sweep, proposal approval/rejection, rollup, and verification endpoints MUST require `requireOperator`.

---

## 3. Component Architecture (`apps/bifrost/src/worldtree/`)

| File | Responsibility |
|---|---|
| `contracts.ts` | Extend with `forceTier4`, `queryMode`, `SignalGrade`, `GradedSource`, `NorthstarReport`, `LikewiseMergeCandidate`, `OptimizationProposal`, `OptimizerStatus`, `VerificationReceipt`. |
| `cascade.ts` | Add `forceTier4` / `mode: 'hybrid'` multi-hit Tier 3 + Tier 4 synthesis (respecting SIR_GHOST air-gap). |
| `northstar.ts` | Lady Mnemosyne 5-Tier Signal Grader (`S/A/B/C/D`), SHA-256 deduplicator, Northstar alignment scorer (`0..1`), Merlin TOON Distillation Crystal compiler, and 50-source cleaning planner. |
| `consolidator.ts` | CloudBrain-wide Likewise Notebook Detector & Merge Planner (Jaccard domain-tag similarity + title normalization + Pro 300-source capacity check + root UUID overload audit). |
| `optimizer.ts` | `WorldTreeLivingOptimizer` orchestrator: hybrid ingest-hook + bounded periodic sweep, autonomous Tier 1–3 compaction, Anya L7 HITL proposal ring buffer (`<= 128`), `approve`/`reject` execution, root tissue rollup (`rollupRootTissue`), and live verification (`verifyOptimization`). |
| `router.ts` | Mount `/optimizer/status`, `/optimizer/sweep`, `/optimizer/proposals`, `/optimizer/proposals/:id/approve`, `/optimizer/proposals/:id/reject`, `/optimizer/consolidate`, `/optimizer/verify`, and `/rollup`. |
| `server.ts` | Instantiate `worldTreeOptimizer`, attach ingest-time 50-source trigger hook, broadcast `WORLDTREE_OPTIMIZER_*` WS events on `worldtree` topic, export `worldTreeOptimizer`. |

---

## 4. Data Flow & Autonomy State Machine

```text
[Ingest / Periodic Sweep / Manual POST /optimizer/sweep]
        │
        ▼
[1. Lady Mnemosyne Audit] ──► Score Northstar Alignment (0..1) + SHA-256 Dedupe + 5-Tier Grade (S..D)
        │
        ├──► (sources >= 50) ──► Autonomous Tier 1-3 Clean:
        │       • Remove <= 10 exact duplicates locally
        │       • Compact Grade C cluster -> Merlin TOON Crystal in Tier 3 VFS
        │       • Invalidate Tier 1 L1 LRU + notify Go Sidecar /v1/vfs/reload
        │
        ├──► (pruneCount > 10 OR drift >= 15 clustered OR sources >= 225/255)
        │       └──► Stage Signed OptimizationProposal (status = PENDING_HITL)
        │
        └──► [2. CloudBrain-Wide Consolidator (321 Notebooks)]
                • Detect Likewise Sister Notebooks (Jaccard >= 0.55 / title match / combined <= 250)
                • Detect Root UUID Overloading (knights sharing a0a4bfb9-...)
                └──► Stage Signed MERGE_LIKEWISE / DETACH_ROOT_UUID Proposals (PENDING_HITL)
                        │
                        ▼
             [Anya L7 Iron Gate] ──► POST /proposals/:id/approve (with SIR_GHOST air-gap check)
                        │
                        ▼
        [3. NotebookLM UI / Live Verification] ──► POST /optimizer/verify
                • Verify sources_live delta, crystal presence, absorbed_notebooks, & manifest sync
```

---

## 5. Error Handling & Testing Strategy

- **Fail-Safe Relay**: If Tier 4 NotebookLM relay is offline or returns non-2xx during approved proposal execution, Tier 3 local tissue remains intact and the proposal transitions to `EXECUTION_FAILED` with an error receipt (never silently drops sources).
- **Single-Flight Sweep Lock**: Concurrent sweeps are coalesced (`isSweeping` guard) to prevent CPU/RAM spikes.
- **TDD Verification (`optimizer.test.ts`)**:
  - 50-source autonomous clean trigger + SHA-256 dedupe + Merlin TOON Crystal emission.
  - Northstar drift detection + Mitosis proposal staging.
  - CloudBrain-wide likewise notebook merge detection + Pro 300-source capacity guard.
  - Anya L7 Iron Gate: `<= 10` local clean auto-runs; `> 10` prunes, Mitosis splits, and Tier 4 likewise merges require explicit approval.
  - SIR_GHOST air-gap blocks secrets from Tier 4 promotion/verification.
  - Hybrid `forceTier4` / `mode: 'hybrid'` query synthesis.
  - End-to-end Express HTTP tests for all `/v1/worldtree/optimizer/*` endpoints.
  - Live CloudBrain-wide sweep against the real 321-node `NOTEBOOK_MANIFEST.json` + NotebookLM UI verification.
