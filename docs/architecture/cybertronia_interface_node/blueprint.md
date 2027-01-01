# Blueprint: Cybertronia Interface Node — Full Ecosystem, Laptop Server, and Edge Command Center

> **Cartridge:** `Hive IDE v6.0 Sovereign Engineering Cartridge` (`cartridge-hive-ide-swarm` v1.0.0, risk cap `T1`, max 8 workers, 512 MB per worker) + `.camelot/cartridges/ENGINEER.md`
> **Gate:** `ANYA_OMEGA` (Ingress First / Egress Last, L7 policy gate)
> **Prompt source (Anya-ingressed):** `03_VAULT/UKG/nodes/Ω_IMPLEMENTATION_DAG_SYMBOLECT_BOOTSTRAP.nkg` (D.A.G. Symbolect Engine SDE v1.0) + `03_VAULT/runtime_state/open_notebook/dag_symbolect_forge_source.md`
> **CloudBrain anchor:** root tether `a0a4bfb9-e847-4c38-be39-7aee398f0795`; D.A.G. Symbolect Forge notebook `259b796f-fdd0-48c0-a68e-607dd2053d22` (canonical, absorbed duplicate `bd21baa5-acea-4000-bff2-013f67a8b279`); local source tissue UUID `35443475-22d1-5bd9-8ccb-8b0a3ac6a4f8`
> **Base snapshot:** branch `feat/invisioned-marketing-digital-factory`, HEAD `11b34e9f5`, 2026-12-31
> **Symbolect:** `|🧠⊗(⚡💬)⟩ ⟨Omega:Cybertronia|Interface_Node|Laptop_Server|Edge_Command_Center|VPS_Hub|CloudBrain_4Tier|DAG_SDE_v1.0|Hive_IDE_Cartridge⟩`

---

## 0. Evidence classes

Every claim in this document uses one of four classes from `harness.md`:

| Class | Meaning in this blueprint |
| :--- | :--- |
| `confirmed` | Exists in the working tree at HEAD `11b34e9f5` and is named by a real path. |
| `planned` | New contract, endpoint, or behavior to build in `tasks.md`. |
| `aspirational` | Direction or future capability, not committed to this DAG. |
| `rejected` | Explicitly out of scope or forbidden by a hard constraint. |

---

## 1. Intent (Anya-sanitized Northstar)

**Raw intent:** Make Cybertronia the interface node for the full Camelot ecosystem. It integrates a laptop server and an edge command center, uses the four-tier CloudBrain, reads the World Tree Reforge prompt as Anya, and uses Merlin's mathematical D.A.G. bootstrap to drive parallel development under the engineering cartridge.

**Anya L7 normalization:**
- Subject: `Cybertronia` (`100.118.224.52`, host `C:\Users\vizio\CAMELOT_OS`).
- Role: **interface/control plane node** (read, present, route, gate), **not** canonical state owner. VPS Hub remains the stateful primary peer.
- Integrated peers: local Cybertronia services, laptop server (`scripts/laptop-server/`), edge command center (S26 `100.106.246.126`, `apps/excalibur-cmd-1`, `packages/mobile-node`), and VPS Hub (`100.110.180.18`).
- Memory: four-tier CloudBrain cascade, offline-first, no direct secret export.
- Execution: SDE v1.0 five phases → D.A.G. topology → parallel waves → verification gates → Anya egress.

**Rejected inputs (negative prompt firewall):** secrets/tokens/keys/passwords in prompts, manifests, logs, or bundles; paid cloud paths; direct writes to `main`; auto-merge; auto-deploy; bypassing `HUMAN_GATE`; new `.py` files; hand-editing `PROVENANCE_LEDGER.md`; RAM above 4096 MB on a node or above 8192 MB on the sovereign server.

**Confirmed code anchors:**
- `docs/architecture/cybertronia_node_roles.md` — Cybertronia as secondary interface node; always-on `go_router :8077` and `bifrost_sidecar :8011`; optional `:8092`, `:10100`, `:3002`.
- `control_plane/cybertronia_boot.ps1` — Windows supervisor for the Cybertronia daemons.
- `scripts/check_mesh_health.mjs` — Node ESM replacement for legacy Python mesh probes.
- `scripts/laptop-server/start-bifrost.ps1` — laptop Bifrost + mcp-query supervisor with Tailscale-gated remote MCP.
- `apps/vmax-shell/` — React 19 / Vite PWA shell with `hybridSync.ts` (PRIMARY_CYBERTRONIA → FAILOVER_VPS_HUB → OFFLINE_EDGE), `webgpuEdge.ts`, `webmcp.ts`, `HtmxIsland.tsx`.
- `apps/bifrost/src/server.ts` — Bifrost gateway serving `/health`, `/v1/vpsmax`, `/v1/multivoice`, `/v1/worldtree`, `/htmx`.
- `docs/architecture/cybertronia_vmax_ascension/` — completed Living Node ↔ VPS Hub offline bootstrap/reforge layer; this blueprint extends it, it does not duplicate or replace it.

---

## 2. CloudBrain grounding and World Tree Reforge prompt

### 2.1 Four-tier CloudBrain cascade

| Tier | Store / access | Port / path | Role on the interface node | Failure behavior |
| :--- | :--- | :--- | :--- | :--- |
| **L1 Flash cache** | Redis and Go Bifrost sidecar; in-memory fallback | `:8011` sidecar; `apps/bifrost` in-memory | Short-TTL interface status, turn counters, locks, hot scratchpad | Serve stale/`DEGRADED` status with timestamp; never block the shell |
| **L2 Vector memory** | Qdrant (`:6333`) + MemCastle SQLite-vec KNN | through VPS Hub / Bifrost | Semantic recall for command hints and notebook lookup | Mark L2 `DARK`; continue with L3 |
| **L3 Local living tissue** | Open-Notebook VFS, offline Markdown/JSON | `03_VAULT/runtime_state/open_notebook/` | Air-gapped knight tissues, VKG crystals, local outbox | Primary local source; queue changes for L4 sync |
| **L4 Sovereign cloud brain** | NotebookLM WorldTree mesh, 352 notebooks | root `a0a4bfb9-e847-4c38-be39-7aee398f0795` via VPS Hub | Macroscopic research and cross-document synthesis | Read cached summaries; do not invent missing L4 state |

Rule: Cybertronia is a reader/router of CloudBrain and an owner of L3 local tissue/outbox only. Canonical multi-tier reconciliation and hub publication stay on the VPS Hub (`authorityEpoch`, `syncSequence` from `/v1/vpsmax/state`).

### 2.2 How the Reforge prompt shapes the DAG

The World Tree Reforge prompt (`Ω_IMPLEMENTATION_DAG_SYMBOLECT_BOOTSTRAP.nkg`, SDE v1.0) defines five gated phases:

1. **Ingress / Sanitize** — Anya normalizes intent, removes forbidden data classes, compiles a Symbolect anchor.
2. **Graph** — split work into independent nodes, assign owners, files, acceptance, and edges.
3. **Forge** — parallel workers implement only inside their assigned file scopes.
4. **Crucible** — verify each node against contracts, tests, security, and resource ceilings before integration.
5. **Egress / Crystalize** — Anya compresses results into evidence and a reviewable summary; only then is the work eligible for promotion.

This blueprint maps those phases to the artifacts: phase 1–2 are in this file and `tasks.md`, phase 3 is the parallel waves in `tasks.md`, phase 4 is `verification.md`, phase 5 is the egress gate in `verification.md` (evidence ledger and Symbolect summary).

---

## 3. Topology

```mermaid
graph TD
  U[Operator / Browser] -->|HTMX + WebMCP + PWA| S[Cybertronia Interface Shell<br/>apps/vmax-shell :3010]
  S -->|same-origin /v1,/htmx,/health| B[Cybertronia Bifrost :3001]
  B --> R[go_router :8077]
  B --> C[bifrost_sidecar :8011 L1 cache]
  B --> W[CloudBrain bridge<br/>L1/L2/L3 + outbox]
  B --> P[Anya L7 command gate]
  B -.tailnet.-> V[VPS Hub 100.110.180.18<br/>:3001 Bifrost / :8095 Hermes]
  B -.tailnet.-> L[Laptop Server<br/>Bifrost :3001 + mcp-query :7800]
  L --> M[mcp-query / multivoice Anya shim]
  B -.tailnet.-> E[Edge Command Center<br/>S26 100.106.246.126]
  E --> EO[voice orb / uplink]
  E --> EC[apps/excalibur-cmd-1 + mobile-node]
  V --> CB[(CloudBrain L1-L4<br/>authorityEpoch / syncSequence)]
  W --> NB[(Open-Notebook VFS L3)]
```

### 3.1 Node roles

| Node | Address | Role in this plan | RAM ceiling | Existing entrypoints |
| :--- | :--- | :--- | :--- | :--- |
| **Cybertronia (interface node)** | `100.118.224.52` / `127.0.0.1` | Operator interface, peer status aggregation, Anya-gated command dispatch, L3 local tissue + outbox | **4096 MB node** | `control_plane/cybertronia_boot.ps1`, `apps/vmax-shell`, `apps/bifrost` |
| **Laptop server** | Tailscale IP of the laptop (`REMOTE_MCP_URL` must be tailnet) | Local/fallback execution backend; mcp-query; optional Anya compiler shim | **4096 MB node** | `scripts/laptop-server/start-bifrost.ps1`, `apps/mcp-query` |
| **Edge command center** | S26 `100.106.246.126` | Field commands, voice I/O, mobile/Excalibur relay | **4096 MB node** | `cmd/s26-uplink`, `cmd/s26-voice-orb`, `apps/excalibur-cmd-1`, `packages/mobile-node` |
| **VPS Hub** | `100.110.180.18` (public `162.35.107.134`) | Canonical state, CloudBrain L2/L4 broker, Bifrost `:3001`, Hermes `:8095` | **8192 MB server** | `scripts/vps_hub_bootstrap.sh`; live units `camelot-bifrost-router`, `camelot-hermes-relay`, `camelot-s26-voice-orb`, `camelot-doctor.timer` |

### 3.2 Interface node responsibilities

- Present one operator view of local services, laptop server, edge command center, and VPS Hub.
- Keep the existing shell failover order unchanged: `PRIMARY_CYBERTRONIA → FAILOVER_VPS_HUB → OFFLINE_EDGE`.
- Treat laptop server and edge command center as **federated peers** (status and commands), not as replacement authority tiers.
- Route every mutating command through Anya L7 policy, with explicit HITL for risky classes.
- Expose CloudBrain status and queue sync requests; never claim L1/L2/L4 state that is not confirmed.
- Stay within 4096 MB working set; trim optional lanes first (`omnivoice`, `opencodex`, `cognitive_service`).

### 3.3 Out of scope / rejected

- Moving canonical state ownership from VPS Hub to Cybertronia (`rejected`).
- Replacing `apps/pwa` production shell with a new app (`rejected`; extend `apps/vmax-shell` as the ecosystem shell).
- New `.py` runtime/probe files (`rejected`; use Node ESM, Go, PowerShell, or TypeScript).
- Direct cloudflared URL → Vercel production rewires during normal interface mode (`rejected` for this workflow; interface mode uses a stable tailnet/Funnel URL or explicit operator action).
- Hand-editing `PROVENANCE_LEDGER.md` (`rejected`; hook + sync only when committing).

---

## 4. Interface node contract (planned v1, owned by T00)

All routes are served by Cybertronia Bifrost unless noted. Non-loopback access is tailnet-only (`100.64.0.0/10` or `*.ts.net`). Every response sets `cache: no-store` and must contain zero secret values.

### 4.1 Endpoint map

| Endpoint | Method | Auth | Status | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `/health` | GET | loopback/tailnet | `confirmed` | Existing Bifrost health |
| `/v1/vpsmax/state` | GET | operator | `confirmed` | Existing hub state: `authorityEpoch`, `syncSequence`, nodes, RAM governance |
| `/v1/multivoice/personas` | GET | operator | `confirmed` | Persona list and startup knight |
| `/v1/multivoice/route` | POST | operator | `confirmed` | Anya-governed route call |
| `/htmx/*` | GET | loopback/tailnet | `confirmed` | Server-driven fragments for `HtmxIsland` |
| `/v1/interface/status` | GET | loopback/tailnet | `planned` | Aggregated local + peer status and memory snapshot |
| `/v1/interface/peers` | GET | loopback/tailnet | `planned` | Laptop server, edge command center, VPS Hub descriptors |
| `/v1/interface/commands` | POST | operator + Anya L7 | `planned` | Allowlisted commands; `428` when HITL approval is required |
| `/v1/interface/cloudbrain/status` | GET | loopback/tailnet | `planned` | L1–L4 tier status and last sync markers |
| `/v1/interface/cloudbrain/sync` | POST | operator | `planned` | Queue a bounded sync request; returns `202` when queued |

### 4.2 Core contract types

```ts
export type InterfacePeerKind = 'cybertronia' | 'laptop-server' | 'edge-command-center' | 'vps-hub';
export type InterfaceHealth = 'LIVE' | 'DEGRADED' | 'DARK' | 'UNKNOWN';
export type InterfaceRiskClass = 'read_only' | 'low' | 'high' | 'destructive';

export interface InterfaceNodeStatus {
  schemaVersion: 'interface-node/1';
  nodeId: InterfacePeerKind;
  generatedAt: string;              // ISO-8601 UTC
  health: InterfaceHealth;
  services: Array<{ name: string; port?: number; health: InterfaceHealth }>;
  ram: { usedMb: number | null; totalMb: number | null; ceilingMb: 4096 | 8192 };
  cloudbrain: { l1: InterfaceHealth; l2: InterfaceHealth; l3: InterfaceHealth; l4: InterfaceHealth };
  secretsSerialized: false;
}

export interface InterfaceCommandRequest {
  target: 'cybertronia' | 'laptop-server' | 'edge-command-center';
  action: string;                   // allowlisted verb only
  riskClass: InterfaceRiskClass;
  approvalToken?: string;           // required for high/destructive or HUMAN_GATE
  payload?: Record<string, unknown>; // max 16 KB, no secret-like fields
}
```

Invariants:
- `secretsSerialized` is always literal `false`.
- `action` must match the T50 allowlist. High/destructive requests without an approval token fail closed with `428`.
- Probe timeouts: `2000 ms` for health probes, `450 ms` for shell failover probes (existing `hybridSync` default).
- Sync/outbox bodies are capped at `256 KB` per event; payloads over cap are rejected.
- No shell component reads `localStorage`/DOM for authority state; server responses are the source.

### 4.3 Anya L7 decision table (T50)

| Risk class | Policy result | HITL token | Behavior |
| :--- | :--- | :--- | :--- |
| `read_only` | ALLOW | not needed | Return data |
| `low` | ALLOW if action is allowlisted and tailnet | not needed | Dispatch, audit event |
| `high` | HITL | required | `428` + approval route; no dispatch |
| `destructive` | HITL + explicit operator token | required | `428`; never auto-approved |
| secret-like payload (`secret|token|key|password`) | DENY | n/a | `403`, route to `SIR_GHOST`, no echo of value |
| paid cloud / auto-merge / auto-deploy / main-branch write | DENY | n/a | `403` |

---

## 5. Merlin's mathematical D.A.G. bootstrap

### 5.1 Formal model

Let the task graph be `G = (V, E)`:
- `V` = the tasks in `tasks.md`.
- `E = {(u, v) : u must finish before v starts}` from the dependency column.
- Level function: `level(v) = 0` if `v` has no predecessors, else `1 + max(level(u) for (u, v) in E)`.
- Wave assignment: all tasks with the same level run in the same wave. Per the engineering cartridge, `max_workers = 8`, so every wave must satisfy `|{v : level(v) = w}| ≤ 8`.
- Critical path: longest directed path `T00 → T10 → T12 → T13 → T71` (5 edges). Any delay on these nodes delays the egress gate.
- Invariants:
  1. **Acyclic:** no node depends on a later-level node.
  2. **Scope exclusivity:** concurrent nodes write disjoint file sets; shared touchpoints (`apps/bifrost/src/server.ts`, `App.tsx`, `start-bifrost.ps1`, `excalibur-cmd-1/server.ts`) have a single owner or a chained dependency.
  3. **Contract freeze:** `T00` defines the types and route names; downstream nodes do not redefine them.
  4. **Gate before merge:** no node is `DONE` until its acceptance check and matching verification gate in `verification.md` pass.
  5. **Fail closed:** missing peer or missing policy token returns `DEGRADED`/`DENY`; it never invents state or auto-approves.

### 5.2 Wave plan

| Wave | Tasks (parallel) | Count | Goal |
| :--- | :--- | :---: | :--- |
| 0 | `T00` | 1 | Freeze interface contract and types |
| 1 | `T01, T10, T11, T20, T31, T50` | 6 | Probe CLI, shell overview + discovery, laptop launcher mode, S26 telemetry, Anya client policy |
| 2 | `T12, T21, T30, T40, T51, T52, T60` | 7 | Peer panels, laptop autostart, edge status API, gateway interface router, RAM guard, WebMCP tools, CloudBrain bridge |
| 3 | `T13, T32, T41, T61` | 4 | Command console, edge routing/HITL, HTMX fragments, outbox sync queue |
| 4 | `T70` | 1 | Wire all routes into Bifrost server and refresh contract lock |
| 5 | `T71` | 1 | Run verification gates, record evidence, Anya egress summary |

### 5.3 Task graph

```mermaid
graph TD
  T00[T00 Contract + types] --> T01[T01 Node probe CLI]
  T00 --> T10[T10 Shell overview]
  T00 --> T11[T11 Hybrid discovery peers]
  T00 --> T20[T20 Laptop launcher interface mode]
  T00 --> T31[T31 S26 uplink + orb telemetry]
  T00 --> T50[T50 Anya L7 policy matrix]
  T00 --> T51[T51 RAM + degraded guard]
  T00 --> T30[T30 Edge command center status API]
  T00 --> T40[T40 Bifrost interface router]
  T00 --> T60[T60 CloudBrain bridge]

  T00 --> T12[T12 Laptop + edge peer panels]
  T10 --> T12
  T11 --> T12
  T20 --> T21[T21 Laptop autostart + stable transport]
  T00 --> T52[T52 WebMCP federated tools]
  T50 --> T52
  T40 --> T41[T41 HTMX interface fragments]
  T60 --> T61[T61 Offline outbox + sync queue]
  T40 --> T70[T70 Server wiring + contract lock]
  T41 --> T70
  T60 --> T70
  T61 --> T70

  T12 --> T13[T13 Command console + Anya gate]
  T50 --> T13
  T40 --> T13

  T30 --> T32[T32 Edge routing + HITL]
  T50 --> T32

  T13 --> T71[T71 Verification + egress]
  T21 --> T71
  T32 --> T71
  T51 --> T71
  T52 --> T71
  T70 --> T71
```

---

## 6. Hard constraints (Global Law)

- **RAM:** 4096 MB max per node/daemon; 8192 MB max only on the VPS server. Shell and probe must show `DEGRADED` and trim optional lanes above 3500 MB node usage.
- **No new Python:** all new code is TypeScript/Node, Go, PowerShell, or Rust. Existing legacy Python is untouched.
- **Secrets:** route all secret-like input to `SIR_GHOST`; never serialize secrets into status, logs, tests, or manifests. `config.json` remains boolean presence flags.
- **HITL:** risk `>= 50`, secrets found, destructive operations, force-push, `git gc`, infra purge, and rollback deletes require explicit operator confirmation.
- **Runic authority:** no pasted command token is authority; writes must round-trip against `git status/log/branch`, grep, or ls.
- **Provenance:** never hand-edit `PROVENANCE_LEDGER.md`; if committing, use the PostToolUse hook and `scripts/sync_provenance.py --check`.
- **Generated artifacts:** regen and compare with `scripts/check_generated_artifact_parity.py`; do not hand-edit committed build outputs.

---

## 7. Success definition

The interface node is ready when `T71` records all verification gates green:
1. Shell shows LIVE/DEGRADED/DARK status for local services, laptop server, edge command center, and VPS Hub, and preserves the existing failover order.
2. Laptop server launches in interface mode without automatic Vercel production rewires, and its remote MCP path remains Tailscale-only.
3. Edge status/routing works through `apps/excalibur-cmd-1` and S26 telemetry, with high/destructive commands blocked unless HITL-approved.
4. CloudBrain status and queued sync work offline-first, with L3 as the local source and VPS Hub as authority for L4/L2.
5. All new code passes focused typecheck/test/build/vet checks, zero secrets are serialized, and 4096 MB node ceiling is respected.

See `docs/architecture/cybertronia_interface_node/tasks.md` for parallel work and `docs/architecture/cybertronia_interface_node/verification.md` for gates, commands, and evidence rules.
