# Design: Port prototype data stores into `@camelot/worldtree`

Date: 2026-12-31
Status: draft for user review

## Context

Source prototype: `C:\Users\vizio\Downloads\threejs-world-tree-interface` (standalone Vite + React + Three.js app). It contains three zustand data stores:

1. **`keep`** — redis-like KV: `SET/GET/DEL/KEYS/TTL/EXPIRE/PERSIST/INCR/APPEND/DBSIZE/FLUSHALL`, TTL sweep, 2048-byte capacity, a `exec` command parser, localStorage persistence.
2. **`notes`** — notebook pages (cloud/offline), cells (`note`/`code`/`prompt`), revisions (max 12), cloud sync simulation (`edited → syncing → synced` via timers), offline→cloud send with link/outbox semantics, `toMarkdown`.
3. **`router`** — OmniRoute combos (max 6), targets (provider/model/brain/weight/cost/up), strategies (`priority, weighted, round-robin, p2c, cost-optimized, least-used, lkgp`), `plan()`/`dispatch()` with traces/hits/series, gateway probe (`checkGateway`), `ask`, `toOmniRoute`, `toCurl`.

Target: the existing framework-neutral TypeScript package `packages/worldtree` (barrel exports in `src/index.ts`, colocated `*.test.ts`, vitest, package gates).

## Non-goals

- The prototype's UI (Chrome, Three.js scene, realms, scroll camera) is **out of scope**.
- localStorage persistence is **out of scope** for this slice (in-memory stores only).
- Wiring these stores into `WorldTree`/hub/PWA surfaces is **out of scope** (they are standalone data stores; hosts opt in).

## Global constraints (bind this design)

- Package gates under `packages/worldtree` (run via `npm run verify` in that directory):
  - `check-no-mock-data.mjs` (bans `Math.random(`, `0x…` hex, `?? 4890` in every `.ts/.tsx` under `src/`, tests included).
  - `verify/check-static-gates.mjs`: G2 (no Tailwind utilities / inline `style={}` in TSX), G9 (banned mock literals + `NOT WIRED` rendering in WorldTree.tsx), G10 (no raw hex outside generated token files).
- Biome style: single quotes, semicolons, 2-space indent, lineWidth 100.
- Tests: colocated `*.test.ts` under `packages/worldtree/src`, run with scoped vitest from repo root.
- Package gates: `npm run verify` in `packages/worldtree` (tokens, no-mock, package contract, static gates) and `npx tsc -p packages/worldtree/tsconfig.json --noEmit`.
- No new Python; JS verification order per repo: lint → typecheck → scoped test → build (repo-root lint/typecheck are red pre-existing in this environment; scoped verifications are the practical gate).

## Decisions

### D1 — No zustand
The worldtree workspace has no zustand dependency; the package models state with plain functions + React hooks today. The port will use a tiny framework-neutral store core (getState/setState/subscribe) plus a generic `useStore` hook built on `useSyncExternalStore`. Rationale: no new dependency, matches existing package patterns.

### D2 — Deterministic ordering (G8/G9 compliance)
`plan()` in the prototype uses `Math.random()` for `weighted`, `round-robin`, and `p2c`. Since `Math.random(` is banned in `src/`, the port defines explicit deterministic rules per strategy (to be fixed in the implementation plan; candidates: `priority` = list order; `cost-optimized` = cost asc, stable; `least-used` = used asc, stable; `lkgp` = last-used-first, then list order; `round-robin` = rotate by per-combo turn; `weighted` = weight desc, stable; `p2c` = first two in list order, then order by used asc, stable). Tests assert the deterministic contract.

### D3 — No persistence
Stores are in-memory. Persistence via a storage seam is deferred (YAGNI). Timers: global `setTimeout`/`clearTimeout`; tests use `vi.useFakeTimers`.

### D4 — Empty initial state; seeds opt-in
Initial state is empty (no fabricated seed data). Seed content is exposed via an explicit, named seed function (e.g., `seedDemo()`) that hosts may call; tests construct their own data. This keeps the "no fabricated data" discipline honest.

### D5 — Decomposition into three tasks
The three stores are independent subsystems; they will be planned and executed as three tasks (keep, notes, router), each with:
- source files under `packages/worldtree/src/stores/…`,
- colocated `*.test.ts`,
- barrel exports added to `packages/worldtree/src/index.ts`,
- verification: scoped vitest, package `tsc --noEmit`, `npm run verify` in `packages/worldtree`.

### D6 — Network surface kept, but isolated
`checkGateway()` and `ask()` use `fetch`. They are ported with the same behavior; tests stub `globalThis.fetch`. `toCurl`/`toOmniRoute` are pure exports over a combo.

## Proposed file layout (per store, under `packages/worldtree/src/stores/`)

- `createStore.ts` — framework-neutral store core (`createStore`, types).
- `keep.ts` — `Entry`, `KeepStore` (entries, put/drop/expire/sweep/clear, usedBytes, CAPACITY), `exec()` command parser, HELP text.
- `notes.ts` — `CellKind`, `Cell`, `Output`, `Page`, `Revision`, `NotesStore` (cloud/offline pages, active brain, revisions, sync map, linked/outbox), edit actions (`openPage`, `addPage`, `removePage`, `renamePage`, `addCell`, `patchCell`, `removeCell`, `restore`), `sendToCloud`, `setLinked`, `toMarkdown`, sync timers.
- `router.ts` — `Brain`, `Strategy`, `Target`, `Combo`, `Attempt`, `Trace`, `RouterStore` (combos, selected, traces, series, hits, gateway status), target/combo actions, `plan()`, `dispatch()`, `startTraffic()`, `toOmniRoute`, `toCurl`, `checkGateway`, `ask`.

Plus a generic hook `packages/worldtree/src/hooks/useStore.ts` (or equivalent) and barrel exports in `src/index.ts`.

## Verification plan (per task)

1. `npx vitest run <scoped test paths>` from repo root.
2. `npx tsc -p packages/worldtree/tsconfig.json --noEmit`.
3. `npm run verify --workspace @camelot/worldtree` (or `npm run verify` in the package dir).
4. Barrel export check (index.ts includes the new symbols).

## Open items to fix in the implementation plan

- Exact deterministic ordering rules for each strategy (D2).
- Whether `startTraffic()` is ported (it uses `window.setInterval` and `document.hidden`); if ported, guard for non-browser and allow a start/stop handle.
- Naming and exact export surface for the store core and hook.

## Spec self-review

- Placeholder scan: no TBDs; open items are enumerated above as "to fix in the implementation plan".
- Internal consistency: constraints from the mock-data/static gates are respected by D2/D4/D5.
- Scope check: one design, three decomposed tasks; UI and persistence explicitly excluded.
- Ambiguity check: determinism rules and seed naming are delegated to the plan step, not hidden. (Deferred, explicit.)

---

**Next step (after your approval):** write the design doc to git, then invoke the writing-plans skill to produce the implementation plan, then run the subagent-driven loop (keep → notes → router) consistent with the P4 task sequence.

Please review this spec and tell me if anything needs to change before I commit it.
