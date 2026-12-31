# P4 Opt-in WebGL Depth — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Land the World Tree P4 Depth phase in its core form: a WebGL depth view mounts only when a graph has more than 50 nodes (graphs of 50 or fewer keep the current 2D/CSS stage).

**Architecture:** A shared opt-in predicate (`shouldEnableWebGLDepth`) is added to the `@camelot/worldtree` package. The hub consumes it to gate the existing `WorldTree3D` mount in `WorldTreeHUD`; the pwa gains a React Three Fiber depth view bound to the graph node data, rendered only when the opt-in predicate says so.

**Tech Stack:** TypeScript (strict, `noUncheckedIndexedAccess`), vitest, three.js (`^0.185.1` in hub, `^0.169.0` in pwa), `@react-three/fiber` (pwa), Biome formatting, turbo typecheck/build at repo root.

**Spec:** Design approved in-session: "P4 opt-in WebGL > 50 nodes in the World Tree package and hosts. Opt-in: graphs with ≤ 50 nodes keep the current 2D/CSS stage; graphs with > 50 nodes additionally render a WebGL depth view (hub: reuse existing three + 3d-force-graph substrate and x/y/z node data; pwa: R3F view with deterministically derived positions; WebGL-unavailable falls back to the 2D path. Receipt ticker / index map / pointer parallax deferred."

## Global Constraints

- All JS changes verify in order: `npm run lint`, `npm run typecheck`, scoped test, build (repo-root scripts).
- Scoped tests: `npx vitest run <paths>` from repo root (root vitest config include patterns).
- Package gates for `packages/worldtree`: `npm run verify` (tokens parity, no-mock, package contract, static gates).
- `packages/worldtree` must stay framework-neutral, no Tailwind utilities in TSX, no raw hex outside generated token files, no inline style props (existing G2/G9/G10 gates).
- No fabricated data: opt-in is decided by node count only; no simulated metrics or positions.
- All new code is TypeScript, double quotes, 2-space indent (Biome).

---

### Task 1: Shared opt-in predicate

**Files:**
- Create: `packages/worldtree/src/depth/optIn.ts`
- Test: `packages/worldtree/src/depth/optIn.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `export const WEBGL_MIN_NODE_COUNT = 50;` and `export function shouldEnableWebGLDepth(nodeCount: number): boolean` returning `nodeCount > WEBGL_MIN_NODE_COUNT`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { WEBGL_MIN_NODE_COUNT, shouldEnableWebGLDepth } from './optIn.js';

describe('optIn', () => {
  it('exposes the threshold constant', () => {
    expect(WEBGL_MIN_NODE_COUNT).toBe(50);
  });
  it('enables WebGL only above the threshold', () => {
    expect(shouldEnableWebGLDepth(50)).toBe(false);
    expect(shouldEnableWebGLDepth(51)).toBe(true);
    expect(shouldEnableWebGLDepth(200)).toBe(true);
    expect(shouldEnableWebGLDepth(500)).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run packages/worldtree/src/depth/optIn.test.ts`
Expected: FAIL (module not found)

- [ ] **Step 3: Write minimal implementation**

```ts
export const WEBGL_MIN_NODE_COUNT = 50;
export function shouldEnableWebGLDepth(nodeCount: number): boolean {
  return nodeCount > WEBGL_MIN_NODE_COUNT;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run packages/worldtree/src/depth/optIn.test.ts`
Expected: PASS (1 file, 1 test)

- [ ] **Step 5: Commit**

```bash
git add packages/worldtree/src/depth
git commit -m "feat(worldtree): shared WebGL opt-in predicate (>50 nodes)"
```

### Task 2: Hub opt-in wiring

**Files:**
- Modify: `apps/camelot-vps-hub/src/components/worldtree/WorldTreeHUD.tsx`
- Modify: `packages/worldtree/src/index.ts` (barrel export for the Task 1 predicate — required because Task 1 did not add it)
- Test: none (typecheck covers)

**Interfaces:**
- Consumes: `shouldEnableWebGLDepth`, `WEBGL_MIN_NODE_COUNT` from `@camelot/worldtree` (the barrel export was added in the Task 2 follow-up commit because Task 1 did not add it).
- Produces: none (behavior change only).

- [ ] **Step 1: Import the predicate**

Add to the existing `@camelot/worldtree` import in `WorldTreeHUD.tsx`:
`import { shouldEnableWebGLDepth } from '@camelot/worldtree';`

- [ ] **Step 2: Gate the WorldTree3D mount**

Where the component constructs `new WorldTree3D(c3d, graphData, ...)`, compute first:

```ts
const enable3D = graphData ? shouldEnableWebGLDepth(graphData.nodes.length) : false;
```

Then render the 3D container/view only when `enable3D` is true; when false, keep the current 2D-only rendering (no crash, no leftover WebGL canvas). The `nodeCountSetting === 500 ? 'points' : ...` label mapping and the transition logic are unchanged.

- [ ] **Step 3: Run verification**

Run (from repo root): `npx tsc --noEmit -p apps/camelot-vps-hub` (or the workspace's lint script).
Expected: PASS (exit 0)

- [ ] **Step 4: Commit**

```bash
git add apps/camelot-vps-hub/src/components/worldtree/WorldTreeHUD.tsx
git commit -m "feat(hub): gate WorldTree3D mount on the >50 node opt-in"
```

### Task 3: PWA R3F depth view (opt-in)

**Files:**
- Create: `apps/pwa/src/components/worldtree/depthPositions.ts`
- Create: `apps/pwa/src/components/worldtree/WebGLOptInView.tsx`
- Test: `apps/pwa/src/components/worldtree/depthPositions.test.ts`

**Interfaces:**
- Consumes: `shouldEnableWebGLDepth` from `@camelot/worldtree` (Task 1).
- Produces: `export function deriveNodePositions(nodes: readonly unknown[]): readonly [number, number][]` — deterministic positions (deterministic spiral/grid from the node index; no randomness, no Math.random).

- [ ] **Step 1: Write the failing test for position derivation**

```ts
import { describe, expect, it } from 'vitest';
import { deriveNodePositions } from './depthPositions.js';

describe('deriveNodePositions', () => {
  it('returns one position per node, deterministically', () => {
    const a = deriveNodePositions([{}, {}, {}]);
    const b = deriveNodePositions([{}, {}, {}]);
    expect(a).toEqual(b);
    expect(a).toHaveLength(3);
    expect(new Set(a.map((p) => p.join(','))).size).toBe(3);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run apps/pwa/src/components/worldtree/depthPositions.test.ts`
Expected: FAIL (module not found)

- [ ] **Step 3: Implement position derivation** (deterministic, index-based; no side effects)

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run apps/pwa/src/components/worldtree/depthPositions.test.ts`
Expected: PASS

- [ ] **Step 5: Create the opt-in view component**

`WebGLOptInView` props: `{ readonly nodes: readonly unknown[]; readonly enable: boolean }`. When `enable` is false it renders `null`. When true it renders an R3F `<Canvas>` (lazy, ssr:false pattern per pwa quirks) mapping node i to position `deriveNodePositions(nodes)[i]`. The component must not use Tailwind utilities or inline style props (G2).

- [ ] **Step 6: Commit**

```bash
git add apps/pwa/src/components/worldtree
git commit -m "feat(pwa): opt-in R3F depth view for graphs >50 nodes"
```

## Execution handoff

Plan complete and saved to `docs/superpowers/plans/2026-12-30-p4-opt-in-webgl-depth.md`. Two execution options:

**1. Subagent-Driven (recommended)** - dispatch a fresh subagent per task, review between tasks, fast iteration.

**2. Inline Execution** - execute tasks in this session using executing-plans.

**Which approach?**
