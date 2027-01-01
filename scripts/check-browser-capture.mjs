#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Live check for the Blood Browser HTTP service used by the interface node.
// Exits 0 when markdown and screenshot capture work, 2 when the service is not
// reachable (for example Windows native CLI has no `serve`; use WSL/Docker).
// Never prints tokens or response bodies beyond byte counts.

const BASE_URL = (process.env.BLOOD_BROWSER_URL ?? 'http://127.0.0.1:9222').replace(/\/$/, '');
const TOKEN = process.env.BLOOD_BROWSER_TOKEN ?? '';
const TARGET = process.env.BLOOD_BROWSER_TEST_URL ?? 'https://example.com';

function headers(json) {
  const out = {};
  if (json) out['content-type'] = 'application/json';
  if (TOKEN) out.authorization = `Bearer ${TOKEN}`;
  return out;
}

async function main() {
  try {
    const health = await fetch(`${BASE_URL}/health`, {
      headers: headers(false),
      signal: AbortSignal.timeout(2500),
    });
    if (!health.ok) {
      console.log(
        JSON.stringify(
          { status: 'FAILED', step: 'health', httpStatus: health.status, baseUrl: BASE_URL },
          null,
          2,
        ),
      );
      process.exitCode = 1;
      return;
    }
  } catch (err) {
    console.log(
      JSON.stringify(
        {
          status: 'SKIPPED',
          reason:
            'Blood Browser serve is not reachable. The Windows native CLI has no serve command; run the Linux binary in WSL or Docker on 127.0.0.1:9222.',
          baseUrl: BASE_URL,
          detail: err instanceof Error ? err.message.slice(0, 120) : 'fetch failed',
        },
        null,
        2,
      ),
    );
    process.exitCode = 2;
    return;
  }

  const markdownRes = await fetch(`${BASE_URL}/v1/markdown`, {
    method: 'POST',
    headers: headers(true),
    body: JSON.stringify({ url: TARGET, timeout_ms: 15000 }),
    signal: AbortSignal.timeout(20000),
  });
  const markdown = await markdownRes.text();
  const markdownOk = markdownRes.ok && markdown.trim().length > 0;

  const shotRes = await fetch(`${BASE_URL}/v1/screenshot`, {
    method: 'POST',
    headers: headers(true),
    body: JSON.stringify({ url: TARGET, format: 'png', timeout_ms: 15000 }),
    signal: AbortSignal.timeout(20000),
  });
  const shotType = (shotRes.headers.get('content-type') ?? '').split(';')[0].trim();
  const shotBytes = shotRes.ok ? (await shotRes.arrayBuffer()).byteLength : 0;
  const shotOk = shotRes.ok && shotType.startsWith('image/') && shotBytes > 0;

  const output = {
    status: markdownOk && shotOk ? 'PASS' : 'FAILED',
    baseUrl: BASE_URL,
    checks: {
      health: true,
      markdown: { ok: markdownOk, bytes: markdown.length },
      screenshot: { ok: shotOk, mimeType: shotType || null, bytes: shotBytes },
    },
    secretsSerialized: false,
  };
  console.log(JSON.stringify(output, null, 2));
  process.exitCode = output.status === 'PASS' ? 0 : 1;
}

main().catch((err) => {
  console.log(
    JSON.stringify(
      {
        status: 'FAILED',
        error: err instanceof Error ? err.message.slice(0, 160) : String(err),
      },
      null,
      2,
    ),
  );
  process.exitCode = 1;
});
