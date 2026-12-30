# 🛡️ VERIFICATION: THE IRON GATE TEST PROTOCOLS

## 1. COMPUTATIONAL SUSTAINABILITY AUDITS
To remain within the strict boundaries of local edge computing and reduce carbon and server costs, every build must pass these local verification limits:

- **Memory Leak Sweep:** Simulate 100 concurrent mock clients spawning and disconnecting from the Bifrost WebSocket server. The Node.js server memory footprint (Resident Set Size) must remain below **256MB** [2].
- **Edge Cold-Start Verification:** Run production builds for `apps/pwa`. The unzipped JavaScript bundle size for any active route must stay below **150KB** to guarantee cold starts of less than **120ms** on Vercel Edge.
- **Database Connection Conservation:** Verify that the connection limit parameter in the Prisma DB string is set to `connection_limit=5` to prevent CPU throttling on resource-constrained servers.

## 2. AUTOMATED FUNCTIONAL TESTS (Jest & Playwright)
Run the following test execution scripts inside the CI/CD pipeline on every commit:

### A. Double-Entry Balance Check (`npm run test:vault`)
- **Test:** Attempt to write an unbalanced debit/credit log into the ledger.
- **Assertion:** The Prisma database middleware must reject the operation and throw a `LE_01_UNBALANCED` validation error.

### B. Live WebSocket Synchronization (`npm run test:bifrost`)
- **Test:** Connect a mock WS client to `apps/bifrost`.
- **Assertion:** The server must instantly transmit a payload of type `STATE_UPDATE` containing valid JSON representations of the unified business metrics.

### C. UI Thread & View Swap (`npm run test:e2e`)
- **Test:** Execute Playwright to load the page and click the "Properties" tab.
- **Assertion:** The DOM must update to render the tenant cards and maintenance items without issuing a full page refresh.
- **Status:** ✅ WIRED — Playwright harness in place. Config at `apps/pwa/playwright.config.ts` (builds + serves on port 3100); spec at `apps/pwa/e2e/tab-swap.spec.ts`; run via `npm run test:e2e --workspace=pwa`. The spec stamps a `window.__noReload` sentinel, clicks the "Properties" nav button, asserts the "Obsidian Tower · Unit 12" tenant card renders, and verifies the sentinel + URL are unchanged — proving the `useState`-driven swap in `Dashboard.tsx` does not trigger a full page refresh.

### D. Voice Action Execution (`npm run test:voice`)
- **Test:** Emit a JSON payload resembling `{ type: "VOICE_COMMAND", payload: "add transaction 15000" }` via a test client.
- **Assertion:** Verify that the global portfolio valuation state changes from `$14.2M` to `$14,215,000` inside the next broadcast frame.

---

## 3. CYBERTRONIA BARE-METAL & WORLDTREE VERIFICATION GATES (NO-DOCKER LAW)

Cybertronia operates strictly bare-metal (no Docker daemon) under Global Law 03 (Node ≤ 4,096 MB / Server ≤ 8,192 MB). Verify before promoting Cybertronia or WorldTree changes:

- **MemCastle WAL & Threaded Cognitive Service:**
  ```powershell
  .venv\Scripts\python.exe -m pytest tests/test_memcastle.py tests/test_memcastle_sync.py tests/test_cognitive_service.py tests/test_cognitive_mcp.py -q
  ```
- **PageKeeper Process-Tree RAM Governance & Colony CLI:**
  ```powershell
  .venv\Scripts\python.exe -m pytest tests/test_squire_pagekeeper.py tests/test_squires_colony_cli.py -q
  ```
- **Cybertronia Lockbox & Probes:**
  - `scripts/cybertronia_lockbox_ci.py` (lockbox integrity & secret hygiene)
  - `scripts/cybertronia_cyber_probes.py` (live endpoint & daemon probes)
  - `control_plane/infra/cybertronia_audit.py` (node baseline & drift audit)
- **WorldTree & Ecosystem Sync:**
  - `python scripts/sync_ecosystem.py` → `alignment_status: SYNCHRONIZED`, `scarcity_protocol: PASS`
  - `python -m control_plane.camelot_cli ledger reconcile` → `mirrors_aligned: true`

---

## 4. v10002 SCALABILITY & BACKPRESSURE VERIFICATION GATES

- **Adaptive RAM Backpressure (`SquirePageKeeper.can_admit`):**
  ```powershell
  .venv\Scripts\python.exe -m pytest tests/test_squire_pagekeeper.py -q --reruns=0
  ```
- **SQLite WAL Atomic Job Queue (`control_plane/infra/sqlite_queue.py`):**
  ```powershell
  .venv\Scripts\python.exe -m pytest tests/test_sqlite_queue.py -q --reruns=0
  ```
- **MemCastle Hybrid FTS5 + Vector RRF (`control_plane/infra/memcastle.py`):**
  ```powershell
  .venv\Scripts\python.exe -m pytest tests/test_memcastle.py tests/test_cognitive_service.py -q --reruns=0
  ```

---

## 5. vMAX AUTHORITY ADMISSION — SMT INVARIANTS & ENFORCEMENT GATES

The security invariants enforced by `harness/contracts/authority_admission.py`
(`admit()`) are published as machine-checkable SMT-LIB2 in
**`docs/verification.md.smt2`**. Each assertion mirrors one admission rule:

| Invariant | Rule |
|---|---|
| I1 | no object may claim a future epoch |
| I2 | non-genesis receipts link to the current ledger head |
| I3 | a QR pill is a single-use pointer and never carries a secret |
| I4 | T4 effects and `net_loc_diff > 10` require human approval |
| I5 | control plane ≤ 16 MiB; pill RSS ≤ 72 MiB `[T:VERIFIED]` |
| I6 | deletion cascades all six tiers (partial = leak) |
| I7 | `snapshot_epoch ≤ restore_epoch`, restore under the current epoch |
| bounds | lease TTL ≤ 900 s; Excalibur approval TTL ≤ 300 s `[T:VERIFIED]` |
| portability | memory never travels with a cross-empire pill |

The rows carrying numeric bounds carry the `[T:VERIFIED]` tag the truth-state
gate requires — each bound is machine-checked by the replay battery and the
SMT file below. Rows without numerals need no tag.

Z3 proving the conjunction `sat` demonstrates the rule set is *jointly
realizable* — two contradictory invariants would return `unsat`, i.e. the
published rules could never all be true at once.

- **SMT satisfiability + extended replay battery** (golden receipts, fabric
  chains, Excalibur assertions, crystal/QR/cartridge/lifecycle admission):
  ```powershell
  .venv\Scripts\python.exe -m pytest tests/test_harness_fixtures.py -q
  ```
- **Schema catalog drift gate** (Draft 2020-12 meta-validation, index.json ↔
  disk conformance, in-schema `schema_version` consistency):
  ```bash
  bash scripts/check_schema_drift.sh
  ```
- **Truth-state gate** (every numeric claim row in this document carries an
  explicit `[T:...]` epistemic tag from `camelot-truth-state/1`):
  ```bash
  bash scripts/check_truth_state.sh
  ```

[PROVISIONAL] Historical reports under `docs/` predate the truth-state tag
law; the gate hard-guards this document and reports the wider tree as an
advisory count until each report is re-tagged. All three gates run in CI via
`.github/workflows/harness-gate.yml`.


