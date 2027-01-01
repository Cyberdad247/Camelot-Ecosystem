# Tasks: Cybertronia Interface Node — Parallel D.A.G. Implementation

> **Cartridge:** `Hive IDE v6.0 Sovereign Engineering Cartridge` (`cartridge-hive-ide-swarm`, max 8 workers, 512 MB per worker) + `.camelot/cartridges/ENGINEER.md`
> **Gate:** `ANYA_OMEGA` (ingress/egress) · **Architecture:** `MERLIN_OMEGA` · **Verification:** `SIR_BORIS`
> **Cartridge-compatible workers:** `MERLIN_OMEGA`, `SIR_VISAGE`, `SIR_CODEX`, `SIR_BORIS` (per `cartridge-hive-ide-swarm` manifest); `ANYA_OMEGA` owns L7 policy authority.
> **Symbolect:** `|🧠⊗(⚡💬)⟩ ⟨Omega:DAG|Wave0_Contract|Wave1_Foundation|Wave2_Edges|Wave3_Commands|Wave4_Wire|Wave5_Egress⟩`
> **Source prompt:** `03_VAULT/UKG/nodes/Ω_IMPLEMENTATION_DAG_SYMBOLECT_BOOTSTRAP.nkg` (SDE v1.0)
> **Status key:** `TODO` (not started) · `DOING` · `BLOCKED` · `DONE` (gate passed)

---

## 1. Rules for parallel workers

1. Work only inside the file scope of your task. If you need another task's file, stop and escalate to the integration owner (`T70`/`T71`).
2. `T00` types and route names are frozen. Do not redefine contract fields in feature tasks; import or match them.
3. Never write secrets, tokens, or `.env` values into code, fixtures, logs, or evidence. Secret-like input routes to `SIR_GHOST`.
4. New runtime/probe code must be TypeScript/Node, Go, or PowerShell. No new `.py` files.
5. Each node is `DONE` only after its acceptance commands pass and the linked verification gate in `verification.md` is recorded.
6. Files touched by more than one task are serialized by the dependency chain: `apps/bifrost/src/server.ts` (`T70` only), `apps/vmax-shell/src/App.tsx` (`T10` then `T13`), `scripts/laptop-server/start-bifrost.ps1` (`T20` then `T21`), `apps/excalibur-cmd-1/server.ts` (`T30` then `T32`).
7. RAM per worker instance ≤ 512 MB; whole node ≤ 4096 MB; VPS server ≤ 8192 MB. If a node exceeds 3500 MB, drop optional lanes before continuing.

---

## 2. Task index

| ID | Task | Owner | Target files | Depends on | Wave | Status |
| :--- | :--- | :--- | :--- | :--- | :---: | :---: |
| **T00** | Freeze interface contract and shared TypeScript types (routes, peer kinds, status/command shapes, risk classes) | `SIR_VISAGE` | `apps/vmax-shell/src/lib/interfaceContract.ts` (new) | — | 0 | DONE |
| **T01** | Build Node ESM probe CLI for Cybertronia, laptop server, edge command center, VPS Hub, and CloudBrain tier status | `SIR_BORIS` | `scripts/interface-node-probe.mjs` (new) | T00 | 1 | DONE |
| **T10** | Add interface overview IA and local service/self status view to shell | `SIR_VISAGE` | `apps/vmax-shell/src/App.tsx`, `apps/vmax-shell/src/components/InterfaceOverview.tsx` (new) | T00 | 1 | DONE |
| **T11** | Extend hybrid discovery to expose federated peer descriptors without changing authority failover order | `SIR_VISAGE` | `apps/vmax-shell/src/lib/hybridSync.ts`, `apps/vmax-shell/src/lib/hybridSync.test.ts` | T00 | 1 | DONE |
| **T20** | Add interface mode to laptop server launcher (stable URL path, no automatic Vercel rewire, Tailscale-only MCP gate preserved) | `SIR_CODEX` | `scripts/laptop-server/start-bifrost.ps1`, `scripts/laptop-server/README.md` | T00 | 1 | DONE |
| **T31** | Add interface-compatible health/metrics telemetry to S26 uplink and voice orb | `SIR_BORIS` | `cmd/s26-uplink/main.go`, `cmd/s26-uplink/main_test.go`, `cmd/s26-voice-orb/main.go`, `cmd/s26-voice-orb/orb_udp_test.go` | T00 | 1 | DONE |
| **T50** | Implement client Anya L7 policy matrix, command allowlist, and secret/paid-cloud denylist | `ANYA_OMEGA` | `apps/vmax-shell/src/lib/interfacePolicy.ts` (new), `apps/vmax-shell/src/lib/interfacePolicy.test.ts` (new) | T00 | 1 | DONE |
| **T12** | Add laptop peer panel and edge command center panel to shell | `SIR_VISAGE` | `apps/vmax-shell/src/components/LaptopPeerPanel.tsx` (new), `apps/vmax-shell/src/components/EdgeCommandPanel.tsx` (new) | T00, T10, T11 | 2 | DONE |
| **T21** | Update laptop autostart to pass interface-mode flags and keep stable transport behavior | `SIR_CODEX` | `scripts/laptop-server/install-autostart.ps1`, `scripts/laptop-server/README.md` | T20 | 2 | DONE |
| **T30** | Add read-only edge command center status endpoint/descriptor and mobile-node heartbeat field | `SIR_CODEX` | `apps/excalibur-cmd-1/src/server/interfaceNode.ts` (new), `apps/excalibur-cmd-1/src/server/apiApp.ts`, `packages/mobile-node/camelot-mobile-node.js` | T00 | 2 | DONE |
| **T40** | Implement Bifrost interface router (`/v1/interface/status`, `/peers`, `/commands`) with Anya L7 revalidation and fail-closed peer probes | `SIR_CODEX` | `apps/bifrost/src/interface_types.ts` (new), `apps/bifrost/src/interface_router.ts` (new), `apps/bifrost/src/interface_router.test.ts` (new) | T00 | 2 | DONE |
| **T51** | Implement RAM/degraded guard for 4096 MB node ceiling and 8192 MB server profile | `ANYA_OMEGA` | `apps/vmax-shell/src/lib/resourceGuard.ts` (new), `apps/vmax-shell/src/lib/resourceGuard.test.ts` (new) | T00 | 2 | DONE |
| **T52** | Register trusted read-only WebMCP tools for interface status and peer cards; deny mutating tools unless Anya-approved wrapper | `SIR_VISAGE` | `apps/vmax-shell/src/lib/webmcp.ts`, `apps/vmax-shell/src/lib/webmcp.test.ts` | T00, T50 | 2 | DONE |
| **T60** | Implement CloudBrain bridge for L1–L4 status and L3/VPS sync metadata (read-only view + port interface) | `MERLIN_OMEGA` | `apps/bifrost/src/interfaceCloudbrain.ts` (new), `apps/bifrost/src/interfaceCloudbrain.test.ts` (new) | T00 | 2 | DONE |
| **T13** | Add Anya-gated command console to shell and wire overview/peers/commands into the shell layout | `SIR_VISAGE` | `apps/vmax-shell/src/components/CommandConsole.tsx` (new), `apps/vmax-shell/src/App.tsx` | T12, T50, T40 | 3 | DONE |
| **T32** | Add edge command routing with Anya policy and HITL enforcement for high/destructive actions | `SIR_CODEX` | `apps/excalibur-cmd-1/src/server/interfaceNode.ts` (new), `apps/excalibur-cmd-1/src/server/apiApp.ts`, `packages/mobile-node/camelot-mobile-node.js` | T30, T50 | 3 | DONE |
| **T41** | Add interface HTMX fragments (`/htmx/interface/status`, `/htmx/interface/peers`) for `HtmxIsland` | `SIR_VISAGE` | `apps/bifrost/src/htmx_router.ts`, `apps/bifrost/src/htmx_router.test.ts` | T40 | 3 | DONE |
| **T61** | Implement bounded offline outbox and CloudBrain sync queue using L3 local tissue | `MERLIN_OMEGA` | `apps/bifrost/src/interfaceOutbox.ts` (new), `apps/bifrost/src/interfaceOutbox.test.ts` (new) | T60 | 3 | DONE |
| **T70** | Wire interface routes into `server.ts`, connect CloudBrain/outbox, refresh contract lock | `SIR_CODEX` | `apps/bifrost/src/server.ts`, `CONTRACTS.lock` | T40, T41, T60, T61 | 4 | DONE |
| **T71** | Run all verification gates, record evidence in `verification.md`, produce Anya egress summary | `SIR_BORIS` + `ANYA_OMEGA` | `docs/architecture/cybertronia_interface_node/verification.md` | T13, T21, T32, T51, T52, T70 | 5 | DONE |

---

## 3. Detail by task

### T00 — Interface contract and shared types
- **Owner:** `SIR_VISAGE` · **Wave 0** · **No dependencies**
- **Write:** `apps/vmax-shell/src/lib/interfaceContract.ts` (new). Export `InterfacePeerKind`, `InterfaceHealth`, `InterfaceRiskClass`, `InterfaceNodeStatus`, `InterfacePeer`, `InterfaceCommandRequest`, `InterfaceCommandDecision`, endpoint path constants, and schema version `interface-node/1`. Mirror the types in blueprint §4.2 exactly.
- **Do not:** add network calls, React code, or secret fields. Do not edit `App.tsx`, `hybridSync.ts`, or `server.ts`.
- **Acceptance:** `npm --prefix apps/vmax-shell run typecheck` (after installing deps) passes; `rg "secretsSerialized"` finds literal `false` type; every planned route from blueprint §4.1 appears once in the endpoint constant map.
- **Unblocks:** T01, T10, T11, T20, T30, T31, T40, T50, T51, T60.

### T01 — Node ESM interface probe CLI
- **Owner:** `SIR_BORIS` · **Wave 1** · **Depends T00**
- **Write:** `scripts/interface-node-probe.mjs` (new, Node ESM, stdlib only). Probe with `2000 ms` timeout: local `127.0.0.1:8011`, `:8077`; optional `:8092`, `:10100`, `:3002`; VPS `100.110.180.18:3001`, `:8095`; laptop server descriptor via env `CAMELOT_LAPTOP_URL`; edge command center via env `CAMELOT_EDGE_URL`; CloudBrain L1–L4 health labels if provided by `/v1/interface/status` or `/v1/interface/cloudbrain/status`. Print one JSON object with `checkedAt`, peers, tiers, `secretsSerialized: false`; exit `0` if required local `8011`/`8077` are live, else `2`.
- **Do not:** read `.env` files, print tokens, or shell out to Python. Do not edit `scripts/check_mesh_health.mjs`; leave existing fallback probe intact.
- **Acceptance:** `node scripts/interface-node-probe.mjs` prints valid JSON with `secretsSerialized: false`; exit code is `0` when required local ports respond, `2` otherwise; no secret values in output.

### T10 — Shell interface overview
- **Owner:** `SIR_VISAGE` · **Wave 1** · **Depends T00**
- **Write:** `apps/vmax-shell/src/App.tsx` (overview section only), `apps/vmax-shell/src/components/InterfaceOverview.tsx` (new). Show local services health, RAM ceiling (4096 MB vs 8192 MB server), CloudBrain tier badges (LIVE/DEGRADED/DARK/UNKNOWN), and a link/tab to peer panels. Consume types from `interfaceContract.ts`.
- **Do not:** change `hybridSync.ts`, `webmcp.ts`, `HtmxIsland.tsx`, or install new dependencies. Do not add command execution yet (T13).
- **Acceptance:** `npm --prefix apps/vmax-shell run typecheck` passes; component renders `DEGRADED`/`UNKNOWN` when API data is absent; no `as any`; Tailwind classes resolve in `apps/vmax-shell` config/existing styles.

### T11 — Hybrid discovery with federated peers
- **Owner:** `SIR_VISAGE` · **Wave 1** · **Depends T00**
- **Write:** `apps/vmax-shell/src/lib/hybridSync.ts`, `apps/vmax-shell/src/lib/hybridSync.test.ts`. Keep failover order exactly `PRIMARY_CYBERTRONIA → FAILOVER_VPS_HUB → OFFLINE_EDGE`. Add a non-authority peer resolver that returns descriptors for laptop server (`CAMELOT_LAPTOP_URL`) and edge command center (`CAMELOT_EDGE_URL`) with `UNKNOWN` fallback when absent. Preserve `450 ms` probe timeout.
- **Do not:** add a new failover tier that could override VPS Hub authority; do not change existing exported function signatures.
- **Acceptance:** existing `hybridSync.test.ts` still passes; new tests prove failover order unchanged, peer descriptors never alter `HybridSyncResolution.tier`, and missing env yields `UNKNOWN`.

### T20 — Laptop server interface mode
- **Owner:** `SIR_CODEX` · **Wave 1** · **Depends T00**
- **Write:** `scripts/laptop-server/start-bifrost.ps1`, `scripts/laptop-server/README.md`. Add `-InterfaceMode` flag (or documented equivalent) that: uses existing Bifrost + mcp-query supervision; sets/keeps `REMOTE_MCP_URL` tailnet-only (`100.64.0.0/10` or `*.ts.net`); avoids automatic Vercel env rewire/redeploy when `-SkipVercel` or interface mode is active; supports a stable Tailscale Funnel/named tunnel URL via env `BIFROST_PUBLIC_URL`; logs only non-secret status.
- **Do not:** remove `cloudflared` support, change default behavior for existing KickBox users, or write secrets to logs.
- **Acceptance:** PowerShell parser check passes (`[System.Management.Automation.Language.Parser]::ParseFile`); README documents interface mode; dry inspection confirms `Update-Vercel` cannot run when interface mode/`-SkipVercel` is set; tailnet validation remains in place for `REMOTE_MCP_URL`.

### T21 — Laptop autostart interface flags
- **Owner:** `SIR_CODEX` · **Wave 2** · **Depends T20**
- **Write:** `scripts/laptop-server/install-autostart.ps1`, `scripts/laptop-server/README.md`. Pass interface-mode flags into the Startup launcher; document how to uninstall and how to opt out (default legacy mode preserved unless flag is chosen).
- **Do not:** touch `start-bifrost.ps1` again; no scheduled-task changes outside the existing Startup-folder mechanism.
- **Acceptance:** PowerShell parser check passes; uninstall path still works; launcher line includes interface flag only when requested.

### T30 — Edge command center status API
- **Owner:** `SIR_CODEX` · **Wave 2** · **Depends T00**
- **Write:** `apps/excalibur-cmd-1/src/server/interfaceNode.ts` (new), `apps/excalibur-cmd-1/src/server/apiApp.ts`, `packages/mobile-node/camelot-mobile-node.js`. Add read-only status route (e.g. `GET /api/interface/status`) or descriptor returning node id, uptime, voice/uplink availability, and `secretsSerialized: false`; add a non-secret heartbeat field in the mobile node client. Keep all existing routes working.
- **Do not:** add mutating command routes here (T32), expose tokens, or change authentication for existing endpoints.
- **Acceptance:** existing tests/build for `apps/excalibur-cmd-1` pass (or `npm --prefix apps/excalibur-cmd-1 run typecheck`/`build` where available); status response contains `secretsSerialized: false`; no secret-like keys in response.

### T31 — S26 uplink and voice orb telemetry
- **Owner:** `SIR_BORIS` · **Wave 1** · **Depends T00**
- **Write:** `cmd/s26-uplink/main.go`, `cmd/s26-uplink/main_test.go`, `cmd/s26-voice-orb/main.go`, `cmd/s26-voice-orb/orb_udp_test.go`. Add or normalize a read-only health/metrics JSON field set for interface probing: service identity, live/dark state, version, no secrets. Preserve UDP voice behavior and existing `/metrics` contract.
- **Do not:** change UDP ports, break `reuseport` files, or add Python.
- **Acceptance:** `(cd cmd/s26-uplink && gofmt -l . && go vet ./... && go test ./...)`; `(cd cmd/s26-voice-orb && gofmt -l . && go vet ./... && go test ./...)`; both pass with no output from `gofmt -l`.

### T50 — Anya L7 client policy matrix
- **Owner:** `ANYA_OMEGA` · **Wave 1** · **Depends T00**
- **Write:** `apps/vmax-shell/src/lib/interfacePolicy.ts` + `interfacePolicy.test.ts` (new). Implement pure decision function `evaluateInterfaceCommand(request)` matching blueprint §4.3. Allowlist per target (cybertronia/laptop-server/edge-command-center). Deny secret-like payload keys/values by key pattern (`secret|token|key|password`), paid-cloud actions, auto-merge/auto-deploy/main writes, and unknown actions. Require approval token for `high`/`destructive`; return `{ decision: 'ALLOW' | 'DENY' | 'HITL', reason, code }`.
- **Do not:** perform network calls, read files, or log payload values. Do not add new dependencies.
- **Acceptance:** `npm --prefix apps/vmax-shell run typecheck` and focused vitest for `interfacePolicy.test.ts` pass; table tests cover every row of blueprint §4.3.

### T12 — Laptop and edge peer panels
- **Owner:** `SIR_VISAGE` · **Wave 2** · **Depends T00, T10, T11**
- **Write:** `apps/vmax-shell/src/components/LaptopPeerPanel.tsx`, `EdgeCommandPanel.tsx` (new). Render peer status using contract types: label, health, last checked, endpoint source (env/config), memory note (laptop ≤ 4096 MB), and "open command console" affordance for T13. Use `T11` verdicts, not local assumptions.
- **Do not:** fetch directly from non-tailnet URLs, add buttons that mutate state, or modify `App.tsx` (T13 wires the panels).
- **Acceptance:** typecheck passes; components render offline/unknown states without throwing; no network call inside render.

### T40 — Bifrost interface router
- **Owner:** `SIR_CODEX` · **Wave 2** · **Depends T00**
- **Write:** `apps/bifrost/src/interface_router.ts` + `interface_router.test.ts` (new). Express router implementing `/v1/interface/status`, `/v1/interface/peers` (GET) and `/v1/interface/commands` (POST). Revalidate Anya policy server-side using the same risk table (do not trust client-only checks). Probe peers server-side with `2000 ms` timeout and injectable fetchers for tests. Return `428` for HITL, `403` for denied, `400` for invalid payload/over 16 KB, `202` for accepted low/read-only command dispatch. `status` includes local services, RAM snapshot, CloudBrain tier placeholders (filled by injected port), `secretsSerialized: false`. Use tailnet/localhost guard consistent with existing `requireOperator`/mesh middleware patterns.
- **Do not:** edit `server.ts` (T70 wires it), call Python, or return stale data without `generatedAt`. Do not depend on T60 internals; accept a `CloudBrainPort` callback.
- **Acceptance:** `(cd apps/bifrost && npx vitest run src/interface_router.test.ts)` (or repo workspace equivalent) passes; tests cover `200/400/403/428/202` and missing-peer `DEGRADED`; no unhandled promise rejections on timeout.

### T51 — RAM and degraded-mode guard
- **Owner:** `ANYA_OMEGA` · **Wave 2** · **Depends T00**
- **Write:** `apps/vmax-shell/src/lib/resourceGuard.ts` + `resourceGuard.test.ts` (new). Pure helpers: `classifyRamUsage(usedMb, profile: 'node' | 'server')`; node ceiling `4096`, server ceiling `8192`; `DEGRADED` above `3500 MB` node usage; `DARK` above ceiling; recommend trimming optional lanes in order `omnivoice → opencodex → cognitive_service`. Never disable required `go_router`/`bifrost_sidecar`.
- **Do not:** read OS metrics directly in this module, add new dependencies, or change server settings.
- **Acceptance:** focused vitest passes; boundary tests at 3499/3500/3501/4096/4097 (node) and 8192/8193 (server) MB.

### T52 — WebMCP trusted tools
- **Owner:** `SIR_VISAGE` · **Wave 2** · **Depends T00, T50**
- **Write:** `apps/vmax-shell/src/lib/webmcp.ts`, `webmcp.test.ts`. Keep existing `registerCamelotWebMcpTools` behavior. Add read-only trusted tool definitions for interface status/peers and a mutating wrapper that calls `evaluateInterfaceCommand` before `execute`; denied/HITL returns a structured refusal and never calls the underlying executor. All tool descriptions keep `[ANYA_OMEGA_L7_GATE]`.
- **Do not:** register tools automatically without safe fallback; break unsupported-browser fallback; use `as any` to mask types.
- **Acceptance:** existing `webmcp.test.ts` passes; new tests prove denylist/HITL blocks executor invocation and read-only tools are marked `readOnly: true`.

### T60 — CloudBrain bridge
- **Owner:** `MERLIN_OMEGA` · **Wave 2** · **Depends T00**
- **Write:** `apps/bifrost/src/interfaceCloudbrain.ts` + `interfaceCloudbrain.test.ts` (new). Export a `CloudBrainPort` implementation that reports tier health/status for L1 (sidecar/in-memory), L2 (vector availability), L3 (`03_VAULT/runtime_state/open_notebook/` path presence + readable crystal markers via injectable fs), L4 (hub metadata via `/v1/vpsmax/state` `authorityEpoch`/`syncSequence`, read-only), and exposes a sync-request builder. No state mutation in this task. Fail closed to `UNKNOWN`/`DARK` with reason when data is missing.
- **Do not:** edit `apps/bifrost/src/worldtree/*` existing files in this task, write to L4, or require network in unit tests. Do not read secret files.
- **Acceptance:** focused vitest passes with fixture data and missing-tier cases; output type matches blueprint §4.1 contract and always has `secretsSerialized: false`.

### T13 — Command console and shell wiring
- **Owner:** `SIR_VISAGE` · **Wave 3** · **Depends T12, T50, T40**
- **Write:** `apps/vmax-shell/src/components/CommandConsole.tsx` (new), `apps/vmax-shell/src/App.tsx`. Wire `InterfaceOverview`, `LaptopPeerPanel`, `EdgeCommandPanel`, and `CommandConsole` into the shell layout. Commands build `InterfaceCommandRequest`, evaluate `evaluateInterfaceCommand`, show `HITL REQUIRED` state with approval input for high/destructive, and POST `/v1/interface/commands` only when allowed/approved. Display server refusal reasons without echoing secrets.
- **Do not:** bypass the client policy check, call peer hosts directly, or touch `hybridSync.ts`/`webmcp.ts`.
- **Acceptance:** `npm --prefix apps/vmax-shell run typecheck` passes; focused tests (if added colocated) pass; high/destructive without token never sends a POST; secret-like payload shows DENY and is not sent.

### T32 — Edge command routing with HITL
- **Owner:** `SIR_CODEX` · **Wave 3** · **Depends T30, T50**
- **Write:** `apps/excalibur-cmd-1/src/server/interfaceNode.ts` (new), `apps/excalibur-cmd-1/src/server/apiApp.ts`, `packages/mobile-node/camelot-mobile-node.js`. Add Anya-gated command route or forwarder for edge actions. Server-side policy revalidation with same risk table; deny secret-like payloads; require approval token for high/destructive and return `428` when missing; never auto-approve. Preserve existing routes and auth.
- **Do not:** log request bodies containing secret-like keys, add a bypass flag, or enable auto-deploy/merge.
- **Acceptance:** tests or route-level checks cover `200/400/403/428`; build/typecheck passes; no request body secrets in logs.

### T41 — Interface HTMX fragments
- **Owner:** `SIR_VISAGE` · **Wave 3** · **Depends T40**
- **Write:** `apps/bifrost/src/htmx_router.ts`, `htmx_router.test.ts`. Add `GET /htmx/interface/status` and `/htmx/interface/peers` fragments that render same-origin HTML from the interface router/cloudbrain status. Escape all peer-supplied strings (`&`, `<`, `>`, `"`, `'`); no inline secrets; no script tags.
- **Do not:** change existing `/htmx/*` fragments' behavior or bypass T40 status logic.
- **Acceptance:** existing `htmx_router.test.ts` passes; new tests assert escaped output for hostile peer name and `DEGRADED` text for offline peers.

### T61 — Offline outbox and CloudBrain sync queue
- **Owner:** `MERLIN_OMEGA` · **Wave 3** · **Depends T60**
- **Write:** `apps/bifrost/src/interfaceOutbox.ts` + `interfaceOutbox.test.ts` (new). Implement bounded queue (max event `256 KB`, append-only L3 file under `03_VAULT/runtime_state/open_notebook/` or path injected for tests), idempotency key, drain/retry with backoff metadata, and sync-request state. Must not mark drained until hub returns success metadata (`authorityEpoch`, `syncSequence`). Deny payloads with secret-like keys.
- **Do not:** write to L4 directly, edit T60 files, or delete queued events on transient failure.
- **Acceptance:** focused vitest passes: oversize reject, secret-key reject, offline queue persists, simulated hub failure keeps event, success drain advances marker.

### T70 — Server wiring and contract lock
- **Owner:** `SIR_CODEX` · **Wave 4** · **Depends T40, T41, T60, T61**
- **Write:** `apps/bifrost/src/server.ts`, `CONTRACTS.lock` (generated only). Mount `/v1/interface` router with `CloudBrainPort` from T60 and outbox endpoint(s) from T61; ensure `/v1/interface/cloudbrain/status` and `/sync` are available per blueprint §4.1. Wire status into existing WebSocket/HTMX flows only if needed, without changing existing routes. Regenerate lock with `scripts/verify_contracts_lock.sh --generate` from repo root.
- **Do not:** hand-edit `CONTRACTS.lock`, modify feature modules, or weaken operator/tailnet checks.
- **Acceptance:** Bifrost typecheck/tests pass (`npm --prefix apps/bifrost run typecheck` and focused vitest/server test); `scripts/verify_contracts_lock.sh --check` passes; `curl`/smoke checks against local server return `200` for `/health` and expected status codes for interface routes.

### T71 — Verification and Anya egress
- **Owner:** `SIR_BORIS` + `ANYA_OMEGA` · **Wave 5** · **Depends T13, T21, T32, T51, T52, T70**
- **Write:** `docs/architecture/cybertronia_interface_node/verification.md` (evidence ledger section only). Run all gates in `verification.md`, record pass/fail with command and timestamp, label evidence class, and attach the Anya Symbolect summary. If committing: use the ledger hook, restore skip-worktree rules per AGENTS.md, and verify `sync_provenance.py --check`; never hand-edit `PROVENANCE_LEDGER.md`. Stop on any HITL trigger or secret finding.
- **Do not:** mark failed gates passed, skip checks, or auto-approve HITL events.
- **Acceptance:** every verification gate has recorded evidence and status; blocked/failed gates are listed with owner and next action; egress summary is compressed and includes no secrets.

---

## 4. Dependency graph (same as blueprint §5.3)

```mermaid
graph LR
  T00 --> T01
  T00 --> T10
  T00 --> T11
  T00 --> T20
  T00 --> T31
  T00 --> T50
  T00 --> T51
  T00 --> T30
  T00 --> T40
  T00 --> T60
  T00 --> T12
  T10 --> T12
  T11 --> T12
  T20 --> T21
  T00 --> T52
  T50 --> T52
  T40 --> T41
  T60 --> T61
  T40 --> T70
  T41 --> T70
  T60 --> T70
  T61 --> T70
  T12 --> T13
  T50 --> T13
  T40 --> T13
  T30 --> T32
  T50 --> T32
  T13 --> T71
  T21 --> T71
  T32 --> T71
  T51 --> T71
  T52 --> T71
  T70 --> T71
```

## 5. Critical path and wave capacity

- **Critical path:** `T00 → T10 → T12 → T13 → T71` (5 edges).
- **Max wave width:** 7 tasks (Wave 2), under the cartridge `max_workers = 8` ceiling.
- **Shared-file serialization:** `App.tsx` (T10 → T13), `start-bifrost.ps1` (T20 → T21), `excalibur-cmd-1/server.ts` (T30 → T32), `server.ts` (T70 only).
- **Blocker rule:** if a node fails its gate, do not start downstream nodes until the failure is fixed or the node is explicitly deferred in writing.
