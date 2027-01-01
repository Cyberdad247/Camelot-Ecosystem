# Awesome Blood Catalog Integration

> **Source:** `https://github.com/ExtraBinoss/awesome-blood` (CC0-1.0 for the list; linked projects keep their own licenses)
> **Status:** implemented in working tree (uncommitted) · **Gate:** `ANYA_OMEGA_L7`

## What this adds

A small, read-only catalog layer that surfaces Blood-language projects relevant to the interface
node (browser capture, MCP, secret redaction, Markdown, TOON, local knowledge). It does **not**
vendor, install, or run any linked project.

## Parts

| Part | Path | Role |
| :--- | :--- | :--- |
| Sync script | `scripts/sync-awesome-blood.mjs` | Downloads `README.md`, `LIBRARIES.md`, `DEVELOPER_TOOLS.md`; parses entries; writes totals and 60 relevant picks to L3. |
| Local catalog (L3) | `03_VAULT/runtime_state/open_notebook/blood_awesome_catalog.json` | Lean metadata: schema `blood-awesome/1`, counts, category counts, picks. |
| Bifrost route | `GET /v1/interface/blood/catalog` (`apps/bifrost/src/interfaceBloodCatalog.ts`) | Loopback/tailnet only; serves local catalog; `503 CATALOG_UNAVAILABLE` when missing; `secretsSerialized: false`. |
| Shell helper | `apps/vmax-shell/src/lib/browserPreview.ts` → `fetchBloodCatalog` | Same-origin fetch with schema check. |
| Shell panel | `apps/vmax-shell/src/components/BloodCatalogPanel.tsx` | Shows counts and pick links with `rel="noopener noreferrer nofollow"`; text only. |

## Run

```sh
node scripts/sync-awesome-blood.mjs          # refresh catalog (network)
npm run check:browser-ui                     # headless UI check incl. catalog pick + browser panel
```

Env overrides: `AWESOME_BLOOD_CATALOG_PATH` (sync output), `CAMELOT_BLOOD_CATALOG_PATH` (gateway read).

## Watchlist (review before any adoption)

These picks match the current stack. Treat them as evaluation candidates only — check license,
maintenance, and security first.

- `blood-browser` — the headless browser already wrapped by the guarded adapter.
- `CageMCP` — capability rules and secret redaction for MCP tool requests (fits Anya L7 / `SIR_GHOST`).
- `blood-mcp` / `blood-mcp-sdk` / `blood-mcp-http` — MCP client/server building blocks (fits WebMCP / Bifrost tools).
- `bloodspill` — redact secrets and personal data from shell/tool output (fits outbox/log scrubbing).
- `bloody-markitdown` — document to Markdown conversion (fits L3 capture pipeline).
- `toon-blood` — TOON encode/decode (fits Symbolect inner bus).
- `ksearch` — Markdown search + knowledge graph server (fits Open-Notebook browse).

## Guardrails

- Catalog metadata only; no auto-install, no auto-run.
- Links open in a new tab with `noopener noreferrer nofollow`.
- No secrets read or written; no new `.py` files.
- Counts matched the live list at sync time (`3,681` parsed entries, `16` categories; the list header
  states `3,682`, so one entry likely uses a format the parser skips). Verify on refresh.

## Verification

- `node scripts/sync-awesome-blood.mjs` — wrote catalog with 60 picks.
- Bifrost `tsc --noEmit`; vitest `interfaceBloodCatalog.test.ts` (2) + `interfaceBrowser.test.ts` (12) + `interface_router.test.ts` (6) — pass.
- Shell typecheck, tests, build — pass (`fetchBloodCatalog` test included).
- `npm run check:browser-ui` — PASS: checks panel, live markdown capture, policy denial, catalog pick, WebMCP tool.
- `npm run check:browser-capture` — PASS via WSL2 Blood Browser `serve` (markdown + PNG screenshot).
