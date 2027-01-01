# Verification: Cybertronia Interface Node

> **Gate:** `ANYA_OMEGA` (egress) · **Verification owner:** `SIR_BORIS` · **Cartridge:** `Hive IDE v6.0 Sovereign Engineering Cartridge` + `.camelot/cartridges/ENGINEER.md`
> **Evidence date:** 2026-12-31 (base HEAD `11b34e9f5`); live smoke and DAG check added 2027-01-01 UTC
> **Symbolect:** `|🧠⊗(⚡💬)⟩ ⟨Omega:Verify|Contract|Shell|Laptop|Edge|CloudBrain|Anya_L7|RAM_4GB_8GB|Egress⟩`

---

## 1. Evidence discipline

Use exactly one class per claim:

| Class | Rule |
| :--- | :--- |
| `confirmed` | Command or file check observed in this session/commit; paste the actual result. |
| `planned` | Gate defined for future implementation; not yet run or not yet passing. |
| `aspirational` | Direction with no gate yet; must not be presented as working. |
| `rejected` | Claim disproved by a command or conflicting with a hard constraint. |

Rules:
- Run only the smallest check that covers a change; stop when it passes.
- Do not weaken assertions, skip tests, or hide errors to get green.
- Never paste secret values, tokens, or `.env` contents into evidence.
- A gate is `PASS` only when the command exits `0` and output matches the expected result; otherwise mark `FAIL` with owner and next action.
- Manual UI checks must state that they were not performed if no real browser was used.

---

## 2. Gate matrix

| Gate | Scope / tasks | Command | Expected | Class before implementation |
| :--- | :--- | :--- | :--- | :--- |
| **G0 — Docs and links** | This artifact set | `ls docs/architecture/cybertronia_interface_node/{blueprint,tasks,verification}.md` | 3 files exist; links resolve | `confirmed` (after file creation) |
| **G1 — Contract types** | T00 | `npm --prefix apps/vmax-shell run typecheck` | exit 0, no errors | `planned` |
| **G2 — Shell tests** | T11, T12, T13, T50, T51, T52 | `npm --prefix apps/vmax-shell run test` | vitest green for interface tests and existing tests | `planned` |
| **G3 — Shell build** | T10, T12, T13 | `npm --prefix apps/vmax-shell run build` | Vite build exits 0 | `planned` |
| **G4 — Shell lint** | changed `apps/vmax-shell` files | `npx biome check apps/vmax-shell/src` (or `npm run lint` scoped) | no errors on changed files | `planned` |
| **G5 — Laptop launcher syntax** | T20, T21 | PowerShell parser check on `scripts/laptop-server/start-bifrost.ps1` and `install-autostart.ps1` | `ParseFile` returns 0 errors | `planned` |
| **G6 — Laptop interface mode safety** | T20, T21 | inspect `start-bifrost.ps1` with `-InterfaceMode` / `-SkipVercel`; grep `Update-Vercel` guard; grep tailnet validation | Vercel rewire skipped; `REMOTE_MCP_URL` tailnet-only check present | `planned` |
| **G7 — S26 telemetry** | T31 | `(cd cmd/s26-uplink && gofmt -l . && go vet ./... && go test ./...)`; same for `cmd/s26-voice-orb` | `gofmt -l` empty; vet/test exit 0 | `planned` |
| **G8 — Edge API** | T30, T32 | `npm --prefix apps/excalibur-cmd-1 run build` (and typecheck/test if scripts exist) | exit 0; status route has `secretsSerialized: false`; `428` on high-risk without approval | `planned` |
| **G9 — Bifrost interface router + CloudBrain + outbox** | T40, T41, T60, T61 | `npm --prefix apps/bifrost run typecheck`; focused vitest for `interface_router.test.ts`, `interfaceCloudbrain.test.ts`, `interfaceOutbox.test.ts`, `htmx_router.test.ts` | all pass; status codes `200/400/403/428/202` covered | `planned` |
| **G10 — Server wiring + contract lock** | T70 | `npm --prefix apps/bifrost run typecheck`; Bifrost tests; `scripts/verify_contracts_lock.sh --check` | exit 0; lock matches generated state | `planned` |
| **G11 — Probe CLI** | T01 | `node scripts/interface-node-probe.mjs` | valid JSON, `secretsSerialized: false`, exit `0` when required local ports live, `2` when required local port is dark | `planned` |
| **G12 — Secrets and policy** | T50, T52, T32, T40 | focused policy tests + `rg -n "(secret|token|key|password)" docs/architecture/cybertronia_interface_node apps/vmax-shell/src/lib/interface*` (inspect matches only; no secret values) | no serialized secret values; denylist/HITL tests pass | `planned` |
| **G13 — RAM ceilings** | T51, all runtime work | inspect `/v1/interface/status` RAM fields and supervisor working set; policy boundary tests | node `usedMb ≤ 4096`, degraded warning `> 3500`, server `≤ 8192`; tests pass | `planned` |
| **G14 — Tailnet-only transport** | T20, T40, T30 | code review + route tests for non-tailnet rejection on remote peers | remote peer routes reject non-tailnet/non-loopback hosts where applicable | `planned` |
| **G15 — Provenance (only if committing)** | T71 | `CAMELOT_OS_HOME="C:/Users/vizio/CAMELOT_OS" .venv/Scripts/python.exe scripts/claude_ledger_hook.py` (event JSON via stdin) if ledger row required; `.venv/Scripts/python.exe scripts/sync_provenance.py --check` | `6/6 IN SYNC` (or documented status) after mirror sync; skip-worktree handling per AGENTS.md | `planned` |
| **G16 — Interface DAG docs parity** | T71, `bootstrap.md` | `node scripts/check-interface-dag.mjs` | exit `0`; `20 tasks, 33 edges match bootstrap.md`; exit `1` on drift | `confirmed` (added 2027-01-01) |

Existing non-Python probe baseline (related, not a substitute for G11):
- `node scripts/check_mesh_health.mjs` — probes required local `:8011`/`:8077`, optional local services, VPS `:3001`/`:8095`, and router registry lanes. Keep this existing tool working; T01 must not edit it.

Known documentation drift to resolve or label: `docs/architecture/cybertronia_node_roles.md` and `blueprints/v10002-engineering-deck/validation.md` still reference `scripts/check_cybertronia_always_on.py` and `scripts/check_router_bridge.py`, which are not present at HEAD (`git ls-files` empty). Do not add new `.py` files; use `scripts/check_mesh_health.mjs` and the new `scripts/interface-node-probe.mjs` (Node ESM) as the current probes.

---

## 3. Functional acceptance checklist

### 3.1 Interface shell (T10, T11, T12, T13, T50, T51, T52)
- [ ] Overview shows local services, peer health, CloudBrain tiers, RAM ceiling, and timestamp.
- [ ] Failover order remains `PRIMARY_CYBERTRONIA → FAILOVER_VPS_HUB → OFFLINE_EDGE`; peer descriptors never change authority tier.
- [ ] Missing laptop/edge env produces `UNKNOWN` peer state, not fabricated `LIVE`.
- [ ] Command console `DENY` (secret-like, paid cloud, auto-deploy/merge, main write) never sends a POST.
- [ ] `high`/`destructive` without approval shows HITL state and never dispatches.
- [ ] WebMCP mutating tool refuses before invoking executor when policy returns `DENY`/`HITL`.
- [ ] Node RAM classification: 3499/3500 `LIVE`, 3501–4096 `DEGRADED` (ceiling boundary), 4097+ `DARK`; server 8192 boundary, 8193+ `DARK`.

### 3.2 Laptop server (T20, T21)
- [ ] Interface mode starts existing Bifrost + mcp-query supervision without regressions.
- [ ] Automatic Vercel production rewire is skipped in interface mode or with `-SkipVercel`.
- [ ] Stable URL path documented (`BIFROST_PUBLIC_URL` with Tailscale Funnel/named tunnel).
- [ ] `REMOTE_MCP_URL` remains accepted only for tailnet hosts (`100.64.0.0/10` or `*.ts.net`).
- [ ] Autostart opt-in includes interface flag; default legacy behavior remains; uninstall works.

### 3.3 Edge command center (T30, T31, T32)
- [ ] Read-only edge status route returns node id, uptime, voice/uplink availability, `secretsSerialized: false`.
- [ ] S26 uplink/voice orb health/metrics stay read-only and preserve UDP contract.
- [ ] Edge command route returns `403` on denylist, `428` on HITL-required actions without approval, `400` on invalid/oversize payload.
- [ ] No request bodies with secret-like keys are logged.

### 3.4 CloudBrain and gateway (T40, T41, T60, T61, T70)
- [ ] `/v1/interface/status`, `/v1/interface/peers`, `/v1/interface/commands`, `/v1/interface/cloudbrain/status`, `/v1/interface/cloudbrain/sync` respond per blueprint §4.
- [ ] Missing peer returns `DEGRADED`/`UNKNOWN` with reason; probes honor `2000 ms` timeout.
- [ ] CloudBrain bridge reports L1–L4 status without inventing state; L4 is read-only metadata from hub state.
- [ ] Outbox rejects events `> 256 KB` and secret-like keys; keeps queued events on transient failure; drains only after hub success metadata.
- [ ] HTMX fragments escape hostile peer strings and contain no scripts.
- [ ] `server.ts` mounts all interface routes without changing existing route behavior.

---

## 4. Evidence ledger (filled by T71, 2026-12-31)

| Gate | Run at (UTC) | Command | Result | Class | Notes / owner |
| :--- | :--- | :--- | :--- | :--- | :--- |
| G0 | 2026-12-31 | `ls docs/architecture/cybertronia_interface_node/{blueprint,tasks,verification}.md` | PASS (3 files exist) | `confirmed` | Docs forged; implementation files added per task index |
| G1 | 2026-12-31 | `npm --prefix apps/vmax-shell run typecheck` | PASS (exit 0) | `confirmed` | Root-hoisted deps resolved by npm |
| G2 | 2026-12-31 | `npm --prefix apps/vmax-shell run test` | PASS (4 files, 20 tests) | `confirmed` | `hybridSync`, `interfacePolicy`, `resourceGuard`, `webmcp` |
| G3 | 2026-12-31 | `npm --prefix apps/vmax-shell run build` | PASS (Vite build, 27 modules) | `confirmed` | Build output is gitignored |
| G4 | 2026-12-31 | `npx biome check <changed TS/JS files>` | PASS (28 files, no diagnostics) | `confirmed` | Format + lint clean on touched files |
| G5–G6 | 2026-12-31 | PowerShell `Parser::ParseFile` on both laptop-server scripts; grep for `InterfaceMode`, `Test-TailnetHost`, `SkipVercel -or $InterfaceMode` | PASS (parser exit 0; guards present) | `confirmed` | Parser + inspection only; launcher was not executed (would start processes/download) |
| G7 | 2026-12-31 | `gofmt -l`; `go vet ./... && go test ./...` in `cmd/s26-uplink` and `cmd/s26-voice-orb` | PASS (gofmt empty; both `ok`) | `confirmed` | Includes new `/health` telemetry tests |
| G8 | 2026-12-31 | `tsc --noEmit`; `vitest run src/server/interfaceNode.test.ts`; `npm --prefix apps/excalibur-cmd-1 run build` | PASS (tsc exit 0; 5 tests; Vite+esbuild build exit 0) | `confirmed` | Live S26/edge process not started |
| G9 | 2026-12-31 | Bifrost `tsc --noEmit`; focused `vitest` for `interfaceCloudbrain` (3), `interfaceOutbox` (4), `interface_router` (6), `htmx_router` (29) | PASS (all focused suites) | `confirmed` | Full Bifrost suite not run (focused checks only) |
| G10 | 2026-12-31 | `./scripts/verify_contracts_lock.sh` after `--generate` | PASS (`CONTRACTS.lock OK (29 files)`) | `confirmed` | Lock regenerated for changed S26 Go files; live gateway smoke added 2027-01-01 (see live smoke row) |
| G11 | 2026-12-31 (updated 2027-01-01) | `node scripts/interface-node-probe.mjs` | PASS: dark path exit 2, live path exit 0; valid JSON, `secretsSerialized:false` | `confirmed` | Live path observed 2027-01-01 after aligning probe with CloudBrain protocols (`cloudbrain_bifrost_architecture.md`): L1 sidecar (checks loopback and local host IPs; sidecar binds `100.118.224.52:8011`), L2 Qdrant `:6333` or MemCastle `03_VAULT/memory/memcastle.db`, L3 Open-Notebook dir, L4 VPS Hub health. `go_router :8077` started for the probe run, then stopped; sidecar was already running |
| G12 | 2026-12-31 | Policy/secret/HITL tests in shell, Bifrost, edge; `secretsSerialized:false` grep | PASS (all focused tests) | `confirmed` | Secret-like payloads denied before dispatch; no secret values serialized |
| G13 | 2026-12-31 | `resourceGuard.test.ts` boundary tests | PASS (4 tests) | `confirmed` | Boundary logic covered; live VPS/Node RAM telemetry not checked |
| G14 | 2026-12-31 | `interface_router.test.ts` loopback/Tailscale IP cases | PASS (allow `127.0.0.1`, `::1`, `100.64.0.0/10`; deny private/public non-tailnet) | `confirmed` | Unit-level only; no live non-tailnet HTTP request |
| G15 | — | Provenance hook + `sync_provenance.py --check` | not run | `planned` | Not committing, so ledger row/mirror sync was not needed; never hand-edit ledger |
| G9–G10 live smoke | 2027-01-01 | Built Bifrost with placeholder `DATABASE_URL`; started `node apps/bifrost/dist/server.js` on `:3001` with a local test operator token; curl `/health`, `/v1/interface/{status,peers,cloudbrain/status,commands,cloudbrain/sync}`, `/htmx/interface/*`, `/v1/vpsmax/state`, `/v1/multivoice/personas`, `/api/bifrost/worldtree/health` | PASS (`/health` 200; status/peers/cloudbrain 200 with `secretsSerialized:false`; commands: 401 without token, 202 `read_only`, 403 secret/policy, 428 high without approval, 400 bad/oversize, 202 approved high; sync 202 / secret 403; htmx 200; legacy routes 200; server log only start line) | `confirmed` | Node dist build ran; server stopped and ignored smoke outbox file removed; live `:8011`/`:8077` still dark so interface status is `DARK` as expected |
| G16 | 2027-01-01 | `node scripts/check-interface-dag.mjs`; drift copy with one edge removed | PASS (`interface dag OK (20 tasks, 33 edges match bootstrap.md)`; drift copy exit 1) | `confirmed` | Added `scripts/check-interface-dag.mjs`; fixed 2 missing direct edges (`T00→T12`, `T00→T52`) in bootstrap/tasks/blueprint mermaid graphs |

**Not verified in this pass:** browser UI rendering and layout (no browser opened; check the Interface Node tab visually), live laptop-server launch, live S26 edge voice/uplink, live VPS peer probe, full Bifrost suite, and live non-tailnet rejection. Gateway HTTP smoke on port 3001 and the probe exit `0` path are now confirmed by the live smoke and G11 rows above.

Prior baseline evidence (from earlier verification at commit `11b34e9f5`, not re-run in this doc-writing session): all 9 Go modules passed vet/test; `CONTRACTS.lock OK (29 files)`; VPS doctor 18 checks passed; loopback load probe HTTP 19,534 req/s 0 errors and UDP 46,647/46,647 0 loss; `go test -race` not runnable on host (no gcc, script exits 2).

---

## 5. HITL and escalation triggers

Stop and request explicit operator confirmation when any of these occurs:
- Risk score `>= 50` or a `HUMAN_GATE` job without `CAMELOT_DASHBOARD_OPERATOR_TOKEN`.
- Secret, token, password, or key-like value appears in a manifest, log, test fixture, or command payload (route to `SIR_GHOST`; do not echo value).
- Operation requests force-push, `git gc`, infra purge, rollback delete, auto-merge, auto-deploy, or direct main write.
- Node RAM exceeds 4096 MB or server RAM exceeds 8192 MB; trim optional lanes first and stop if unresolved.
- Any gate failure on the critical path `T00 → T10 → T12 → T13 → T71`; do not advance downstream nodes.

---

## 6. Rollback plan

- Feature code: revert only the task's files via git (no destructive git operations); do not touch unrelated dirty worktree files.
- Interface routes: keep `/health`, `/v1/vpsmax`, `/v1/multivoice`, `/v1/worldtree`, and `/htmx` behavior intact; disable new interface routes by removing their mount in `server.ts` (T70) if a regression is found.
- Shell: old failover behavior remains the default; revert `App.tsx` to prior shell state if the overview/console causes a regression.
- Laptop server: run existing launcher without `-InterfaceMode` to return to legacy behavior; do not delete tunnels or autostart unless the operator asks.
- CloudBrain: outbox is append-only under L3; on failure keep events and stop draining. Do not edit VPS Hub canonical state or hand-edit `PROVENANCE_LEDGER.md`.
- Contract lock: regenerate with `scripts/verify_contracts_lock.sh --generate` after any intentional rollback of locked contract files; verify `--check`.

---

## 7. Egress (Anya Last)

Only after G0–G14 pass (and G15 if committing), produce a compressed egress record:
- What changed, by task ID and file path.
- Gates run with actual results; gates not run listed as not run (no success claims).
- Open risks, HITL events, and follow-up tasks (e.g. unresolved legacy Python probe doc drift).
- Symbolect anchor for the completed work, containing no secrets and no unverified claims.

Egress anchor template:
`|🧠⊗(⚡💬)⟩ ⟨Omega:Cybertronia_Interface_Node|Waves_0-5|Gates:<PASS/FAIL list>|Evidence:<confirmed/planned>⟩`
