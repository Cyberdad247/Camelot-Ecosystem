# Browser Preview Integration: Blood Browser (Guarded)

> **Status:** implemented in working tree (uncommitted) · **Gate:** `ANYA_OMEGA_L7` · **Cartridge:** engineering
> **Upstream:** `https://github.com/context-dot-dev/blood-browser` (MIT, pre-alpha)

## Goal

Add a guarded page-capture service to the Cybertronia interface node. The VMAX shell gets a reader
and screenshot preview panel. Captures can be queued to CloudBrain L3. The shell never calls Blood
Browser directly.

## Topology

```text
VMAX Shell BrowserPreviewPanel / WebMCP tool
        │  same-origin POST /v1/interface/browser/*
        ▼
Bifrost :3001  (tailnet/loopback guard + operator token + URL guard + caps + policy)
        │  loopback HTTP with optional bearer token
        ▼
Blood Browser serve 127.0.0.1:9222 (container or WSL recommended)
```

## Routes (Bifrost)

| Route | Method | Auth | Behavior |
| :--- | :--- | :--- | :--- |
| `/v1/interface/browser/status` | GET | loopback/tailnet | `LIVE`/`DARK` health of the adapter; never leaks token |
| `/v1/interface/browser/capture` | POST | operator token if configured | `markdown`, `text`, `html`, `links`, `metadata`, `extract`; optional `queueToCloudbrain` |
| `/v1/interface/browser/screenshot` | POST | operator token if configured | PNG/JPEG base64 screenshot, size capped |

## Guards in `apps/bifrost/src/interfaceBrowser.ts`

- HTTP(S) URLs only. No credentials in URL. No IPv6 literal hosts.
- Reject loopback, private, link-local, Tailscale, and metadata hosts. Reject `.local`, `.localdomain`, `.internal`.
- Standard ports only: `80`, `443`, `8080`, `8443`.
- Reject secret-like query keys/values and secret-like `spec` fields (`DENIED_SECRET`).
- Response caps: text `200,000` chars, screenshot `2 MB`, spec `16 KB`, timeout `15 s`.
- Returned URL strips query and hash. Page output is never returned as trusted HTML.
- `queueToCloudbrain` writes an L3 Markdown file under `03_VAULT/runtime_state/open_notebook/browser_captures/`
  and enqueues a bounded `browser.capture` event in the interface outbox (256 KB cap, secret scan).
- Fail closed: service down returns `BROWSER_UNAVAILABLE` (503); bad upstream returns 502. Status shows `DARK`.

## Shell (`apps/vmax-shell`)

- `src/lib/browserPreview.ts` — same-origin client. Operator token stays in memory and is sent only as
  `x-operator-token` header.
- `src/components/BrowserPreviewPanel.tsx` — URL field, mode select, extract spec, queue checkbox,
  screenshot `fullPage`, token field, status pill, text/JSON `<pre>` output, `<img>` screenshot preview.
  HTML mode is shown as plain text, never injected into the DOM.
- WebMCP tool `camelot.browser_capture` (action `browser.capture`, risk `read_only`) gated by Anya L7.
- Policy allowlist: `browser.capture` added to `cybertronia.read_only` in shell and Bifrost.

## Env

| Name | Default | Purpose |
| :--- | :--- | :--- |
| `BLOOD_BROWSER_URL` | `http://127.0.0.1:9222` | Adapter target, keep loopback |
| `BLOOD_BROWSER_TOKEN` | empty | Bearer token for Blood Browser `serve`; never returned |
| `CAMELOT_BROWSER_CAPTURE_DIR` | `03_VAULT/runtime_state/open_notebook/browser_captures` | L3 capture store |

## Runbook (operator)

```sh
# On WSL/Docker host (Cybertronia Windows or the Linux VPS Hub):
docker run --rm -d --name camelot-blood-browser \
  -p 127.0.0.1:9222:9222 \
  -e BLOOD_BROWSER_TOKEN="<local-token>" \
  ghcr.io/context-dot-dev/blood-browser
```

Pin the image tag/digest before daily use. Do not publish port `9222`. Never run it on a machine
with high-value secrets unless it is container-isolated. The project has no security audit.

Windows host alternative that was tested here: install the Linux binary in WSL2 and run
`~/.local/bin/blood-browser serve --port 9222 --memory-mb 512` (WSL localhost forwarding exposes
it on `127.0.0.1:9222`). Keep worker count low on the 4 GB node; the default is 8 workers.

## Limits and rejected uses

- Not an interactive browser. It replaces neither `apps/vmax-shell` nor the user's desktop browser.
- No logged-in sessions, cookies, or auth headers are forwarded.
- No e2e testing of our UI. Existing Playwright setup stays.
- DNS rebinding is only partly covered by literal host checks; container network isolation is the
  remaining control. Do not expose port `3001` publicly.

## DNS rebinding guard

The adapter resolves the target hostname before calling Blood Browser (`dns.lookup(all)`) and
blocks if any address is loopback, private, link-local, Tailscale, or multicast. Resolution
failure fails closed. Tests inject fake resolvers (`interfaceBrowser.test.ts`). Residual risk: the
DNS answer can change between our lookup and Blood Browser's own fetch (TOCTOU). Container network
isolation stays the main control.

## Verification checks (run 2027-01-01 UTC)

- `npm --prefix apps/vmax-shell run typecheck` — pass.
- `npm --prefix apps/vmax-shell run test` — 25 tests pass (includes `browserPreview.test.ts` and `browser.capture` policy).
- `npm --prefix apps/vmax-shell run build` — pass.
- Bifrost `tsc --noEmit` — pass. Focused vitest: `interfaceBrowser` (12) + `interfaceBloodCatalog` (2) + `interface_router` (6) — pass.
- Bifrost build with placeholder `DATABASE_URL` — pass.
- `npm run check:browser-capture` — PASS via WSL2 Blood Browser 0.1.14 (`serve --port 9222`): `/health` true, markdown 959 bytes, screenshot `image/png` 86,706 bytes.
- `npm run check:browser-ui` — PASS. Headless Chromium on the built shell + Bifrost: panel heading, LIVE pill, localhost URL denied with `DENIED_POLICY`, live markdown capture of `https://example.com` shown in the panel, awesome-blood catalog pick link, WebMCP tool `camelot.browser_capture`. Screenshot viewed: live markdown output and catalog render on the Interface tab.

WSL2 start command used for the live check:

```sh
wsl -e sh -c '$HOME/.local/bin/blood-browser serve --port 9222 --memory-mb 512'
```

Not verified live: screenshot preview inside the panel (engine screenshot verified by
`check:browser-capture`, panel markdown verified by `check:browser-ui`).
