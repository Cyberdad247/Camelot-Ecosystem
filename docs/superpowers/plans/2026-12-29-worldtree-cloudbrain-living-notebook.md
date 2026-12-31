# World Tree CloudBrain Optimization & Living Notebook System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the CloudBrain-wide Living Camelot-OS Autonomous Notebook Optimizer (Clean at 50 Sources, Northstar Mitosis, Likewise Notebook Consolidation, Anya L7 HITL Iron Gate, Root Tissue Rollup, Hybrid Tier 3+4 Query, and NotebookLM UI Verification) inside `apps/bifrost/src/worldtree/`.

**Architecture:** Modular TypeScript services inside `apps/bifrost/src/worldtree/` (`northstar.ts`, `consolidator.ts`, `optimizer.ts`) wired into `cascade.ts`, `router.ts`, and `server.ts`, backed by `01_KERNEL/memory/NOTEBOOK_MANIFEST.json`, `03_VAULT/runtime_state/open_notebook/`, and the Go Bifrost Sidecar.

**Tech Stack:** TypeScript 5.3, Express 4, Vitest 2.1, Biome 1.9.4, Node.js `>=20`, `camelot-cloudbrain` MCP.

**Spec:** `docs/superpowers/specs/2026-12-29-worldtree-cloudbrain-living-notebook-design.md`

## Global Constraints

- Global Law 3: Node RAM `<= 4096 MB`, Server RAM `<= 8192 MB`; bounded LRU (`<= 256` entries / `<= 64 KiB` each) and bounded proposal ring buffer (`<= 128` items).
- Global Law 6: **0 new `.py` files repo-wide**.
- SIR_GHOST Air-Gap: Secret/confidential payloads blocked from Tier 4 cloud egress.
- Clean at 50 Sources (`DEFAULT_CLEAN_SOURCE_THRESHOLD = 50`); NotebookLM Pro ceiling `300` sources.
- All mutating endpoints gated by `requireOperator`.

---

### Task 1: Extend Contracts & Hybrid Tier 3+4 Cascade Query

**Files:**
- Modify: `apps/bifrost/src/worldtree/contracts.ts`
- Modify: `apps/bifrost/src/worldtree/cascade.ts`
- Test: `apps/bifrost/src/worldtree/worldtree.test.ts`

- [ ] **Step 1:** Add `forceTier4`, `queryMode` (`'cascade' | 'hybrid'`), and Living Notebook Optimizer types (`SignalGrade`, `GradedSource`, `NorthstarAnalysis`, `LikewiseMergeCandidate`, `OptimizationProposal`, `OptimizerStatus`, `VerificationReceipt`) to `contracts.ts`.
- [ ] **Step 2:** Update `WorldTreeCloudBrainCascade.query()` in `cascade.ts` to support `forceTier4` / `queryMode: 'hybrid'` (combining Tier 3 local tissue hits with Tier 4 CloudBrain relay synthesis while strictly preserving SIR_GHOST air-gap enforcement).
- [ ] **Step 3:** Add Vitest assertions in `worldtree.test.ts` verifying hybrid Tier 3+4 merge and air-gap blocking even when `forceTier4: true`.

---

### Task 2: Lady Mnemosyne 5-Tier Grader, 50-Source Cleaner & Merlin TOON Crystal (`northstar.ts`)

**Files:**
- Create: `apps/bifrost/src/worldtree/northstar.ts`
- Test: `apps/bifrost/src/worldtree/optimizer.test.ts`

- [ ] **Step 1:** Implement `gradeSources()`, `analyzeNorthstarDrift()`, and `compileMerlinToonCrystal()` with `DEFAULT_CLEAN_SOURCE_THRESHOLD = 50`, SHA-256 content fingerprinting, `S/A/B/C/D` signal grading, and off-Northstar alignment scoring (`< 0.35`).
- [ ] **Step 2:** Write unit tests in `optimizer.test.ts` covering 50-source trigger, duplicate detection, off-Northstar drift clustering, and Merlin TOON Crystal formatting.

---

### Task 3: CloudBrain-Wide Likewise Notebook Consolidator & Root UUID Audit (`consolidator.ts`)

**Files:**
- Create: `apps/bifrost/src/worldtree/consolidator.ts`
- Test: `apps/bifrost/src/worldtree/optimizer.test.ts`

- [ ] **Step 1:** Implement `findLikewiseMergeCandidates(manifest)` using normalized title similarity, domain-tag Jaccard overlap (`>= 0.55`), same-category / shared-knight grouping, and combined source ceiling (`<= 250` of 300 Pro cap) so master hubs absorb redundant sister notebooks safely.
- [ ] **Step 2:** Implement `auditRootUuidOverload(manifest)` detecting Knights sharing `a0a4bfb9-e847-4c38-be39-7aee398f0795` as their primary notebook instead of `anchor_tether`, plus `findOverThresholdNotebooks(manifest, 50)` flagging every notebook across all 321 nodes at `>= 50` sources.
- [ ] **Step 3:** Add Vitest tests verifying likewise merge detection, Pro 300-source safety guard, and root UUID overload detection.

---

### Task 4: Living Notebook Optimizer, Anya L7 Iron Gate, Rollup & Verifier (`optimizer.ts`)

**Files:**
- Create: `apps/bifrost/src/worldtree/optimizer.ts`
- Modify: `apps/bifrost/src/worldtree/index.ts`
- Test: `apps/bifrost/src/worldtree/optimizer.test.ts`

- [ ] **Step 1:** Implement `WorldTreeLivingOptimizer` with bounded proposal ring buffer (`maxProposals = 128`), single-flight sweep lock, autonomous Tier 1–3 cleaning at `>= 50` sources (`<= 10` local dedupe + Merlin TOON Crystal compaction), and Anya L7 HITL proposal staging for `> 10` prunes, Mitosis splits, Root UUID detachments, and Likewise Notebook Merges.
- [ ] **Step 2:** Implement `approveProposal(id)` / `rejectProposal(id)` with SIR_GHOST air-gap check, `rollupRootTissue()` (`SIR_HELIOS` + `LADY_MNEMOSYNE`), and `verifyOptimization()` checking live NotebookLM manifest/relay state.
- [ ] **Step 3:** Write comprehensive Vitest tests for Tiered Autonomy, Anya Iron Gate approval/rejection, root rollup, and verification receipts.

---

### Task 5: Wire Express Routes, Ingest Hook & WebSocket Broadcasts (`router.ts`, `server.ts`)

**Files:**
- Modify: `apps/bifrost/src/worldtree/router.ts`
- Modify: `apps/bifrost/src/server.ts`
- Test: `apps/bifrost/src/worldtree/optimizer.test.ts`

- [ ] **Step 1:** Mount `/optimizer/status`, `/optimizer/sweep`, `/optimizer/proposals`, `/optimizer/proposals/:id/approve`, `/optimizer/proposals/:id/reject`, `/optimizer/consolidate`, `/optimizer/verify`, and `/rollup` on `createWorldTreeRouter`.
- [ ] **Step 2:** Wire `worldTreeOptimizer` in `server.ts`, hook post-ingest 50-source check on `POST /v1/worldtree/ingest`, and broadcast `WORLDTREE_OPTIMIZER_*` events on the `worldtree` WebSocket topic.
- [ ] **Step 3:** Run Biome check, TypeScript typecheck, full Vitest suite, and `apps/bifrost` build.

---

### Task 6: Live CloudBrain-Wide Audit, Root Rollup & NotebookLM UI Verification

**Files:**
- Run live CloudBrain-wide sweep against `01_KERNEL/memory/NOTEBOOK_MANIFEST.json` (321 notebooks)
- Verify live NotebookLM optimization telemetry via `camelot-cloudbrain` MCP + NotebookLM UI verification
- Record Graphiti fact & MemCastle semantic memory
