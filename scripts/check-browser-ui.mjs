#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Headless Chromium check for the shell Browser Preview panel.
// Starts the built Bifrost gateway on a local port, opens the built shell, and
// verifies: panel renders, policy guard error is visible, WebMCP tool is listed.
// Saves a full-page screenshot to the OS temp dir for manual visual review.
// Exits 0 on pass, 1 on failure, 2 when prerequisites (dist builds/Playwright) are missing.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIFROST_DIST = path.join(ROOT, 'apps', 'bifrost', 'dist', 'server.js');
const SHELL_DIST = path.join(ROOT, 'apps', 'vmax-shell', 'dist', 'index.html');
const PORT = Number(process.env.CHECK_BROWSER_UI_PORT ?? 3013);
const OPERATOR_TOKEN = 'browser-ui-check-token';

function fail(message, code = 1) {
  console.log(JSON.stringify({ status: 'FAILED', message }, null, 2));
  process.exitCode = code;
}

async function waitForHealth(url, attempts = 40) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(800) });
      if (res.ok) return true;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function main() {
  if (!fs.existsSync(BIFROST_DIST)) return fail('apps/bifrost/dist/server.js missing. Run Bifrost build first.', 2);
  if (!fs.existsSync(SHELL_DIST)) return fail('apps/vmax-shell/dist/index.html missing. Run shell build first.', 2);

  let chromium;
  try {
    ({ chromium } = await import('@playwright/test'));
  } catch {
    return fail('Playwright (@playwright/test) is not installed.', 2);
  }

  const server = spawn(process.execPath, [BIFROST_DIST], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      DATABASE_URL:
        process.env.DATABASE_URL ??
        'postgresql://placeholder:placeholder@localhost:5432/placeholder?schema=public',
      OPERATOR_SESSION_TOKEN: OPERATOR_TOKEN,
      BIFROST_ALLOWED_ORIGINS: `http://127.0.0.1:${PORT}`,
      BLOOD_BROWSER_URL: 'http://127.0.0.1:9222',
      ENABLE_HELIOS: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let browser;
  const logs = [];
  server.stdout.on('data', (d) => logs.push(String(d)));
  server.stderr.on('data', (d) => logs.push(String(d)));

  try {
    const base = `http://127.0.0.1:${PORT}`;
    const up = await waitForHealth(`${base}/health`);
    if (!up) return fail('Bifrost did not become healthy on the check port.');

    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 1400 } });
    await page.goto(base, { waitUntil: 'networkidle', timeout: 15000 });

    await page.getByRole('heading', { name: 'Page Capture & Reader' }).waitFor({ timeout: 8000 });
    const statusText = await page.locator('#interface-browser-preview .pill').first().innerText();

    // Fill the guarded URL and token, then trigger the policy denial path.
    await page.getByLabel('Capture URL').fill('http://127.0.0.1:3001/v1/interface/status');
    await page.getByLabel('Operator token').fill(OPERATOR_TOKEN);
    await page.getByRole('button', { name: 'Preview' }).click();
    await page.getByText('Preview failed:').waitFor({ timeout: 8000 });
    const errorText = await page.getByText('Preview failed:').innerText();
    const deniedOk = errorText.includes('DENIED_POLICY');

    // Live capture path: only when Blood Browser serve is up.
    let liveChecked = false;
    let liveCaptureOk = true;
    if (statusText.trim() === 'LIVE') {
      liveChecked = true;
      await page.getByLabel('Capture URL').fill('https://example.com');
      await page.getByRole('button', { name: 'Preview' }).click();
      try {
        await page.locator('#interface-browser-preview .browser-preview pre.code-box').waitFor({
          timeout: 25000,
        });
        const body = await page.locator('#interface-browser-preview .browser-preview pre.code-box').innerText();
        liveCaptureOk = body.length > 0 && !body.includes('Preview failed');
      } catch {
        liveCaptureOk = false;
      }
    }

    // Screenshot the Interface tab with the panel visible.
    const shotPath = path.join(os.tmpdir(), `camelot-browser-ui-check-${Date.now()}.png`);
    await page.locator('#interface-browser-preview').scrollIntoViewIfNeeded();
    await page.screenshot({ path: shotPath, fullPage: true });

    // Check the awesome-blood catalog card and its first pick link.
    await page.getByRole('heading', { name: 'Curated Blood Picks' }).waitFor({ timeout: 8000 });
    await page.locator('#interface-blood-catalog a', { hasText: 'blood-browser' }).first().waitFor({
      timeout: 5000,
    });
    const catalogPickVisible = true;

    // Check WebMCP tool list on the edge tab.
    await page.getByRole('button', { name: /WebGPU \/ WebLLM \/ WebMCP/ }).click();
    await page.getByText('camelot.browser_capture').waitFor({ timeout: 5000 });
    const webMcpListed = true;

    const output = {
      status: deniedOk && webMcpListed && catalogPickVisible && liveCaptureOk ? 'PASS' : 'FAILED',
      pageTitle: await page.title(),
      panelHeading: 'Page Capture & Reader',
      browserStatusPill: statusText.trim(),
      policyDenialVisible: deniedOk,
      liveCaptureChecked: liveChecked,
      liveCaptureOk,
      catalogPickVisible,
      webMcpToolListed: webMcpListed,
      screenshotPath: shotPath,
      secretsSerialized: false,
    };
    console.log(JSON.stringify(output, null, 2));
    process.exitCode = output.status === 'PASS' ? 0 : 1;
  } catch (err) {
    const shotPath = path.join(os.tmpdir(), `camelot-browser-ui-check-fail-${Date.now()}.png`);
    if (browser) {
      const pages = browser.contexts().flatMap((c) => c.pages());
      if (pages[0]) await pages[0].screenshot({ path: shotPath, fullPage: true }).catch(() => {});
    }
    console.log(
      JSON.stringify(
        {
          status: 'FAILED',
          message: err instanceof Error ? err.message.slice(0, 300) : String(err),
          screenshotPath: browser ? shotPath : null,
          serverLogTail: logs.join('').split('\n').slice(-5),
        },
        null,
        2,
      ),
    );
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.kill('SIGTERM');
  }
}

main().catch((err) => {
  fail(err instanceof Error ? err.message.slice(0, 200) : String(err));
});
