# World Tree Prototype Data Stores Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Port the prototype's three data stores (keep, notes, router) into `@camelot/worldtree` as framework-neutral, deterministic, tested stores.

**Architecture:** A tiny framework-neutral store core (`createStore` + `useStore` hook) is introduced first; each store (`keep`, `notes`, `router`) is then built as a `create<Name>Store()` returning a `Store<State>` augmented with bound action methods. The router store consumes the keep store for dispatch side effects. No zustand, no persistence, deterministic `plan()` ordering.

**Tech Stack:** TypeScript (ES2022, strict, `noUncheckedIndexedAccess`), vitest, React 19 (`useSyncExternalStore`), Biome style (single quotes, semicolons, 2-space indent, lineWidth 100).

**Spec:** `docs/superpowers/specs/2026-12-31-prototype-data-stores-design.md`

## Global Constraints

- Banned in every `.ts`/`.tsx` under `packages/worldtree/src` (tests included): `Math.random(`, `0x…` hex literals, `?? 4890` (check-no-mock-data gate).
- No Tailwind utility patterns and no inline `style={` in any `.tsx` under `packages/worldtree/src` (G2).
- No raw hex outside generated token files (G10).
- `WorldTree.tsx` must continue to render `NOT WIRED` and mount the P0.5/P3 surfaces (G9 static gate).
- Biome: single quotes, semicolons, 2-space indent, lineWidth 100.
- Relative imports of TS modules use `.js` extensions (e.g., `./createStore.js`).
- Tests are colocated: `packages/worldtree/src/**/*.test.ts(x)`; run with `npx vitest run <paths>` from repo root.
- Package gates: `npm run verify --workspace @camelot/worldtree`; typecheck: `npx tsc -p packages/worldtree/tsconfig.json --noEmit`.
- Repo-root `npm run lint` / `npm run typecheck` are red pre-existing in this environment; tasks verify with the scoped commands above.

## File Structure

Create:

- `packages/worldtree/src/stores/types.ts` — shared `Brain` type.
- `packages/worldtree/src/stores/createStore.ts` (+ `createStore.test.ts`)
- `packages/worldtree/src/hooks/useStore.ts` (+ `useStore.test.tsx`)
- `packages/worldtree/src/stores/keep.ts` (+ `keep.test.ts`)
- `packages/worldtree/src/stores/notes.ts` (+ `notes.test.ts`)
- `packages/worldtree/src/stores/router.ts` (+ `router.test.ts`)

Modify:

- `packages/worldtree/src/index.ts` — barrel exports for all new public symbols.

---

### Task 1: Store core + useStore hook

**Files:**
- Create: `packages/worldtree/src/stores/createStore.ts`
- Create: `packages/worldtree/src/stores/createStore.test.ts`
- Create: `packages/worldtree/src/stores/types.ts`
- Create: `packages/worldtree/src/hooks/useStore.ts`
- Create: `packages/worldtree/src/hooks/useStore.test.tsx`

**Interfaces:**

Consumes: none.

Produces:

```ts
export interface Store<T> {
  readonly getState(): T;
  setState(updater: (state: T) => T): void;
  subscribe(listener: () => void): () => void;
}
export function createStore<T>(initialState: T): Store<T>;
```

`useStore.ts`:

```ts
import { useSyncExternalStore } from 'react';
import type { Store } from '../stores/createStore.js';

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.getState);
}
```

`types.ts`:

```ts
export type Brain = 'cloud' | 'offline';
```

Test cases for `createStore.test.ts`:

- `createStore` getState returns the initial state.
- `setState` with a functional updater applies the update (immutable state replacement).
- `subscribe` listener is called on `setState`, receives no arguments.
- After `unsubscribe`, the listener is not called.

Test cases for `useStore.test.tsx` (file starts with `// @vitest-environment jsdom`):

- `renderHook(() => useStore(store))` returns the store's current state.
- After `store.setState(...)`, the hook result reflects the new state.

Steps:

- [ ] **Step 1: Write the failing test** `packages/worldtree/src/stores/createStore.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { createStore } from './createStore.js';

describe('createStore', () => {
  it('returns the initial state from getState', () => {
    const store = createStore({ n: 0 });
    expect(store.getState().n).toBe(0);
  });

  it('applies functional setState updates', () => {
    const store = createStore({ n: 0 });
    store.setState((s) => ({ n: s.n + 1 }));
    expect(store.getState().n).toBe(1);
  });

  it('notifies subscribers when state changes', () => {
    const store = createStore({ n: 0 });
    const seen: number[] = [];
    store.subscribe(() => seen.push(store.getState().n));
    store.setState((s) => ({ n: s.n + 1 }));
    expect(seen).toEqual([1]);
  });

  it('stops notifying after unsubscribe', () => {
    const store = createStore({ n: 0 });
    let count = 0;
    const unsub = store.subscribe(() => count++);
    unsub();
    store.setState((s) => ({ n: s.n + 1 }));
    expect(count).toBe(0);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run packages/worldtree/src/stores/createStore.test.ts`
Expected: FAIL — cannot find module `./createStore.js`.

- [ ] **Step 3: Write minimal `createStore.ts`**:

```ts
export interface Store<T> {
  readonly getState(): T;
  setState(updater: (state: T) => T): void;
  subscribe(listener: () => void): () => void;
}

export function createStore<T>(initialState: T): Store<T> {
  let state = initialState;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    setState: (updater) => {
      state = updater(state);
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run packages/worldtree/src/stores/createStore.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Write the failing hook test** `packages/worldtree/src/hooks/useStore.test.tsx`:

```tsx
// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createStore } from '../stores/createStore.js';
import { useStore } from './useStore.js';

describe('useStore', () => {
  it('returns the store state and re-renders on change', () => {
    const store = createStore({ n: 0 });
    const { result } = renderHook(() => useStore(store));
    expect(result.current.n).toBe(0);
    store.setState((s) => ({ n: s.n + 1 }));
    expect(result.current.n).toBe(1);
  });
});
```

- [ ] **Step 6: Run the hook test to verify it fails**

Run: `npx vitest run packages/worldtree/src/hooks/useStore.test.tsx`
Expected: FAIL — cannot find module `./useStore.js`.

- [ ] **Step 7: Write minimal `useStore.ts`**:

```ts
import { useSyncExternalStore } from 'react';
import type { Store } from '../stores/createStore.js';

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.getState);
}
```

- [ ] **Step 8: Run the hook test to verify it passes**

Run: `npx vitest run packages/worldtree/src/hooks/useStore.test.tsx`
Expected: PASS (1 test).

- [ ] **Step 9: Typecheck**

Run: `npx tsc -p packages/worldtree/tsconfig.json --noEmit`
Expected: PASS (exit 0).

- [ ] **Step 10: Update the barrel** `packages/worldtree/src/index.ts` (append):

```ts
export { createStore } from './stores/createStore.js';
export type { Store } from './stores/createStore.js';
export { useStore } from './hooks/useStore.js';
export type { Brain } from './stores/types.js';
```

- [ ] **Step 11: Commit**

```bash
git add packages/worldtree/src/stores/createStore.ts packages/worldtree/src/stores/createStore.test.ts packages/worldtree/src/stores/types.ts packages/worldtree/src/hooks/useStore.ts packages/worldtree/src/hooks/useStore.test.tsx packages/worldtree/src/index.ts
git commit -m "feat(worldtree): store core + useStore hook"
```

---

### Task 2: keep store

**Files:**
- Create: `packages/worldtree/src/stores/keep.ts`
- Create: `packages/worldtree/src/stores/keep.test.ts`

**Interfaces:**

Consumes: `Store` from Task 1.

Produces:

```ts
export interface KeepEntry {
  readonly value: string;
  readonly expiresAt: number | null;
  readonly ttl: number | null;
}
export const CAPACITY = 2048;
export interface KeepState {
  readonly entries: Readonly<Record<string, KeepEntry>>;
}
export interface KeepStore extends Store<KeepState> {
  put(key: string, value: string, ttl?: number | null): boolean;
  drop(key: string): boolean;
  expire(key: string, ttl: number | null): boolean;
  sweep(): void;
  clear(): void;
}
export function createKeepStore(): KeepStore;
export function usedBytes(entries: Readonly<Record<string, KeepEntry>>): number;
export interface ExecReply { ok: boolean; text: string; }
export function exec(store: KeepStore, line: string): ExecReply;
export const HELP: readonly string[];
```

Test cases for `keep.test.ts`:

- `usedBytes` sums UTF-8 byte lengths of each key plus each entry value.
- `createKeepStore()` initial state has `entries: {}`.
- `put('k', 'v')` returns true; `getState().entries['k']` equals `{ value: 'v', expiresAt: null, ttl: null }`.
- `put('k', 'v', 60)` sets `ttl: 60` and `expiresAt` to a future epoch-ms timestamp.
- `put` over `CAPACITY` returns false and does not store the key.
- `drop('k')` returns true and removes the entry; `drop('missing')` returns false.
- `expire('k', null)` clears expiry; `expire('missing', 5)` returns false.
- `sweep()` removes entries whose `expiresAt` is <= now (use fake timers).
- `clear()` empties `entries`.
- `exec(store, 'HELP')` returns ok with the HELP text.
- `exec(store, 'SET k "v"')` then `exec(store, 'GET k')` → ok, text `"v"`; `GET missing` → `(nil)`.
- `exec(store, 'SET k "v" EX abc')` → ok false, text contains `invalid expire time`.
- `exec(store, 'SET k')` (wrong arity) → ok false, text contains `wrong number of arguments`.
- `exec(store, 'DEL k')` → ok, text `(integer) 1`; `DBSIZE` → ok, text `(integer) <n>`.
- `exec(store, 'INCR k')` → ok, `(integer) 1`; `INCR k` again → `(integer) 2`.
- `exec(store, 'APPEND k "x"')` → ok, `(integer) <len>`; `exec(store, 'KEYS *')` lists sorted keys; `exec(store, 'TTL k')` → `(integer) -1` when no expiry; `exec(store, "UNKNOWN")` → ok false, `unknown command`.
- `exec(store, 'EXPIRE k 5')` → ok, `(integer) 1`; `exec(store, 'PERSIST k')` → ok, `(integer) 1` when the key has an expiry, else `(integer) 0`.

Steps:

- [ ] **Step 1: Write the failing test** `packages/worldtree/src/stores/keep.test.ts` covering the test cases above (use `vi.useFakeTimers()` for the sweep/ttl cases; import `createKeepStore`, `usedBytes`, `exec`, `CAPACITY`, `HELP` from `./keep.js`).
- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run packages/worldtree/src/stores/keep.test.ts`
Expected: FAIL — cannot find module `./keep.js`.

- [ ] **Step 3: Write minimal `keep.ts`** implementing `KeepEntry`, `KeepState`, `KeepStore`, `createKeepStore()`, `usedBytes()`, `exec()`, `HELP`, `CAPACITY`, with the semantics from the test cases (SET/GET/DEL/KEYS/TTL/EXPIRE/PERSIST/INCR/APPEND/DBSIZE/FLUSHALL/HELP; arity errors; OOM rejection over `CAPACITY`).
- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run packages/worldtree/src/stores/keep.test.ts`
Expected: PASS.

- [ ] **Step 5: Typecheck**

Run: `npx tsc -p packages/worldtree/tsconfig.json --noEmit`
Expected: PASS (exit 0).

- [ ] **Step 6: Update the barrel** `packages/worldtree/src/index.ts` (append):

```ts
export { createKeepStore, usedBytes, exec, HELP, CAPACITY } from './stores/keep.js';
export type { KeepEntry, KeepState, KeepStore, ExecReply } from './stores/keep.js';
```

- [ ] **Step 7: Commit**

```bash
git add packages/worldtree/src/stores/keep.ts packages/worldtree/src/stores/keep.test.ts packages/worldtree/src/index.ts
git commit -m "feat(worldtree): keep store (KV + exec command surface)"
```

---

### Task 3: notes store

**Files:**
- Create: `packages/worldtree/src/stores/notes.ts`
- Create: `packages/worldtree/src/stores/notes.test.ts`

**Interfaces:**

Consumes: `Store` from Task 1, `Brain` from `packages/worldtree/src/stores/types.ts`.

Produces:

```ts
export type CellKind = 'note' | 'code' | 'prompt';
export interface Output { ok: boolean; text: string; readonly dryRun?: boolean; }
export interface Cell { id: string; kind: CellKind; text: string; output?: Output; }
export interface Page { id: string; title: string; cells: Cell[]; updatedAt: number; }
export interface Revision { id: string; at: number; title: string; cells: Cell[]; }
export type SyncState = 'synced' | 'edited' | 'syncing';
export interface NotesState {
  cloud: Page[];
  offline: Page[];
  active: Record<Brain, string>;
  revisions: Record<string, Revision[]>;
  sync: Record<string, SyncState>;
  syncedAt: number | null;
  linked: boolean;
  outbox: string[];
}
export interface NotesStore extends Store<NotesState> {
  openPage(brain: Brain, id: string): void;
  addPage(brain: Brain): void;
  removePage(brain: Brain, id: string): void;
  renamePage(brain: Brain, id: string, title: string): void;
  addCell(brain: Brain, pageId: string, kind: CellKind, after?: string): void;
  patchCell(brain: Brain, pageId: string, cellId: string, patch: Partial<Cell>): void;
  removeCell(brain: Brain, pageId: string, cellId: string): void;
  restore(pageId: string, rev: Revision): void;
  sendToCloud(id: string): void;
  setLinked(linked: boolean): void;
}
export function createNotesStore(): NotesStore;
export function toMarkdown(page: Page): string;
```

Test cases for `notes.test.ts` (use `vi.useFakeTimers()` for sync and outbox timing):

- `createNotesStore()` initial state: `cloud: []`, `offline: []`, `active: { cloud: '', offline: '' }`, `revisions: {}`, `sync: {}`, `syncedAt: null`, `linked: true`, `outbox: []`.
- `addPage('cloud')` adds a page with one note cell and sets `active.cloud` to the new page id.
- `openPage('offline', id)` sets `active.offline` to `id`.
- `renamePage('cloud', id, 'T')` updates the page title.
- `addCell('cloud', pageId, 'code', afterCellId)` inserts a code cell after the cell with `id === afterCellId`; without `after`, appends.
- `patchCell('cloud', pageId, cellId, { text: 'x' })` updates the cell text.
- `removeCell` removes the cell; removing the last cell leaves `cells: []`.
- `removePage('cloud', id)` removes the page; removing the only page is a no-op.
- Cloud edit simulation: `renamePage`/`patchCell`/`addCell`/`removeCell` on a cloud page sets that page id in `sync` to `'edited'`; advancing fake timers past 1100 ms sets `'syncing'`; past another 900 ms sets `'synced'` and appends a revision to `revisions[pageId]` (max 12).
- `sendToCloud(id)` with a linked store copies the offline page to cloud with id `cloud-<id>`, prepends it, sets `active.cloud` to the copy id, and schedules its sync.
- `sendToCloud(id)` with `linked: false` queues `id` in `outbox`.
- `setLinked(false)` unlinks; `setLinked(true)` drains the outbox (each delivered after 500 ms + i*700 ms, in order).
- `restore(pageId, rev)` sets the page title and cells from `rev`.

Steps:

- [ ] **Step 1: Write the failing test** `packages/worldtree/src/stores/notes.test.ts` covering the test cases above.
- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run packages/worldtree/src/stores/notes.test.ts`
Expected: FAIL — cannot find module `./notes.js`.

- [ ] **Step 3: Write minimal `notes.ts`** implementing the interfaces above (action methods mutate state via `setState`; sync simulation uses `setTimeout` and `clearTimeout`; `restore`, `sendToCloud`, `setLinked` per the test cases).
- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run packages/worldtree/src/stores/notes.test.ts`
Expected: PASS.

- [ ] **Step 5: Typecheck**

Run: `npx tsc -p packages/worldtree/tsconfig.json --noEmit`
Expected: PASS (exit 0).

- [ ] **Step 6: Update the barrel** `packages/worldtree/src/index.ts` (append):

```ts
export { createNotesStore, toMarkdown } from './stores/notes.js';
export type { CellKind, Output, Cell, Page, Revision, SyncState, NotesState, NotesStore } from './stores/notes.js';
```

- [ ] **Step 7: Commit**

```bash
git add packages/worldtree/src/stores/notes.ts packages/worldtree/src/stores/notes.test.ts packages/worldtree/src/index.ts
git commit -m "feat(worldtree): notes store (pages, cells, revisions, sync)"
```

---

### Task 4: router store

**Files:**
- Create: `packages/worldtree/src/stores/router.ts`
- Create: `packages/worldtree/src/stores/router.test.ts`

**Interfaces:**

Consumes: `Store` from Task 1, `KeepStore` from Task 2, `Brain` from `packages/worldtree/src/stores/types.ts`.

Produces:

```ts
export type Strategy = 'priority' | 'weighted' | 'round-robin' | 'p2c' | 'cost-optimized' | 'least-used' | 'lkgp';
export interface Target { id: string; provider: string; model: string; brain: Brain; weight: number; cost: number; up: boolean; }
export interface Combo { id: string; name: string; strategy: Strategy; enabled: boolean; targets: Target[]; maxRetries: number; timeoutSec: number; }
export interface Attempt { label: string; brain: Brain; ok: boolean; tries: number; }
export interface Trace { id: string; at: number; combo: string; attempts: Attempt[]; answered: Attempt | null; sample: boolean; }
export interface RouterState {
  combos: Combo[];
  selected: string;
  traces: Trace[];
  series: number[];
  hits: Record<string, number>;
}
export interface RouterStore extends Store<RouterState> {
  patchCombo(id: string, patch: Partial<Combo>): void;
  patchTarget(comboId: string, targetId: string, patch: Partial<Target>): void;
  moveTarget(comboId: string, index: number, by: number): void;
  addTarget(comboId: string, provider: string, model: string, brain: Brain): void;
  removeTarget(comboId: string, targetId: string): void;
  addCombo(): void;
  removeCombo(id: string): void;
  dispatch(comboId: string, sample?: boolean): Trace | null;
}
export const MAX_ROUTES = 6;
export function createRouterStore(keep: KeepStore): RouterStore;
export function plan(combo: Combo, hits: Record<string, number>, lastGood: Record<string, string>): Target[];
export function toOmniRoute(c: Combo): {
  name: string;
  strategy: Strategy;
  targets: ReadonlyArray<{ provider: string; model: string; weight: number }>;
  config: { maxRetries: number; targetTimeoutMs: number };
};
export function toCurl(c: Combo, origin: string, apiKey?: string): string;
export async function checkGateway(url: string, apiKey?: string, signal?: AbortSignal): Promise<{ status: 'up' | 'down'; detail: string }>;
export async function ask(prompt: string, model: string, url: string, apiKey?: string, signal?: AbortSignal): Promise<string>;
```

Deterministic `plan()` ordering rules (to be implemented per spec D2):

- `priority`: list order.
- `cost-optimized`: sort by `cost` asc, stable.
- `least-used`: sort by `hits[label]` asc, stable.
- `lkgp`: the target whose id is in `lastGood[combo.id]` comes first, then the rest in list order.
- `round-robin`: rotate the list start index by a per-combo turn counter (first call starts at index 0).
- `weighted`: sort by `weight` desc, stable.
- `p2c`: take the first two targets in list order, then order them by `hits[label]` asc, stable.

Test cases for `router.test.ts` (construct combos via small factory helpers; stub `globalThis.fetch` for gateway tests):

- `createRouterStore(keep)` initial state: `combos: []`, `selected: ''`, `traces: []`, `series: <40 zeros>`, `hits: {}`.
- `plan` ordering per strategy (priority/cost-optimized/least-used/lkgp/round-robin/weighted/p2c).
- `dispatch` on a combo with targets [down, up] records a trace with attempts in plan order, `answered` = first up attempt, bumps the last series bin, increments `hits[label]`, and writes `router:last` / `router:count` into the keep store.
- `dispatch` with all targets down: `answered` is null and keep gets `router:last = "<combo.name> > no target up"`.
- `addCombo()` respects `MAX_ROUTES = 6`; adding a 7th is a no-op.
- `removeCombo` keeps at least one combo; `moveTarget` swaps within bounds only.
- `patchTarget` / `patchCombo` apply partial patches.
- `toOmniRoute` maps a combo to the OmniRoute shape; `toCurl` contains the origin and the JSON body.
- `checkGateway` with a stubbed fetch returning `{ ok: true, json: async () => ({ data: [{}, {}] }) }` resolves `{ status: 'up', detail: '2 models available.' }`; on fetch rejection resolves `{ status: 'down', detail: ... }`.
- `ask` with a stubbed fetch returning `{ choices: [{ message: { content: 'hi' } }] }` resolves `'hi'`.

Steps:

- [ ] **Step 1: Write the failing test** `packages/worldtree/src/stores/router.test.ts` covering the test cases above.
- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run packages/worldtree/src/stores/router.test.ts`
Expected: FAIL — cannot find module `./router.js`.

- [ ] **Step 3: Write minimal `router.ts`** implementing the interfaces above, the deterministic `plan()` rules, `dispatch()` (attempts in plan order; first `up` target is `answered`; series/hits/traces updated; keep side effects `router:last` and `router:count`), and the gateway/ask functions with injectable fetch stubs.
- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run packages/worldtree/src/stores/router.test.ts`
Expected: PASS.

- [ ] **Step 5: Typecheck**

Run: `npx tsc -p packages/worldtree/tsconfig.json --noEmit`
Expected: PASS (exit 0).

- [ ] **Step 6: Update the barrel** `packages/worldtree/src/index.ts` (append):

```ts
export { createRouterStore, plan, toOmniRoute, toCurl, checkGateway, ask, MAX_ROUTES } from './stores/router.js';
export type { Strategy, Target, Combo, Attempt, Trace, RouterState, RouterStore } from './stores/router.js';
```

- [ ] **Step 7: Commit**

```bash
git add packages/worldtree/src/stores/router.ts packages/worldtree/src/stores/router.test.ts packages/worldtree/src/index.ts
git commit -m "feat(worldtree): router store (combos, strategies, dispatch, gateway)"
```

## Self-Review

1. **Spec coverage:** D1 (store core + useStore hook) → Task 1; D2 (deterministic plan ordering) → Task 4 rules; D3 (no persistence) → all tasks in-memory; D4 (empty initial state, opt-in seeds) → initial states are empty in every task; D5 (three tasks) → Tasks 2/3/4; D6 (network surface isolated) → Task 4 `checkGateway`/`ask` with fetch stubs; non-goals (UI, persistence) → not implemented.
2. **Placeholder scan:** no TBD/TODO; all steps carry commands, expected results, and concrete test cases.
3. **Type consistency:** `Store`, `Brain`, `KeepStore`, `KeepEntry`, `CAPACITY`, `MAX_ROUTES` are defined before use (Task 1 types; Task 2 keep; Task 4 imports `KeepStore`); plan's ordering rules are fixed here so Task 4 tests assert determinism.

Execution handoff: after saving this plan, choose:

1. **Subagent-Driven (recommended)** - dispatch a fresh subagent per task, review between tasks, fast iteration.
2. **Inline Execution** - execute tasks in this session using executing-plans, batch execution with checkpoints.

Which approach?
