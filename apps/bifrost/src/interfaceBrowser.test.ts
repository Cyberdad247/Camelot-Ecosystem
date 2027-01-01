// SPDX-License-Identifier: MIT

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { describe, expect, it } from 'vitest';
import {
  createInterfaceBrowserClient,
  createInterfaceBrowserRouter,
  isPrivateAddress,
  validatePublicHttpUrl,
} from './interfaceBrowser';

describe('validatePublicHttpUrl (SSRF guard)', () => {
  it('accepts normal public URLs', () => {
    expect(validatePublicHttpUrl('https://example.com/page?q=hello')).toMatchObject({ ok: true });
    expect(validatePublicHttpUrl('http://example.org:8080/a')).toMatchObject({ ok: true });
  });

  it('rejects local, private, tailnet, and metadata hosts', () => {
    for (const bad of [
      'http://localhost:3001',
      'http://127.0.0.1',
      'http://10.0.0.5',
      'http://192.168.1.10',
      'http://172.16.0.1',
      'http://100.110.180.18',
      'http://169.254.169.254/latest/meta-data',
      'http://localhost.localdomain',
      'http://printer.local',
      'http://metadata.google.internal',
      'http://[::1]/',
    ]) {
      expect(validatePublicHttpUrl(bad).ok, bad).toBe(false);
    }
  });

  it('rejects non-http schemes, credentials, odd ports, and secret-like queries', () => {
    expect(validatePublicHttpUrl('ftp://example.com')).toMatchObject({
      ok: false,
      code: 'DENIED_POLICY',
    });
    expect(validatePublicHttpUrl('file:///etc/passwd')).toMatchObject({
      ok: false,
      code: 'DENIED_POLICY',
    });
    expect(validatePublicHttpUrl('https://user:pass@example.com')).toMatchObject({
      ok: false,
      code: 'DENIED_SECRET',
    });
    expect(validatePublicHttpUrl('https://example.com:22')).toMatchObject({
      ok: false,
      code: 'DENIED_POLICY',
    });
    expect(validatePublicHttpUrl('https://example.com/?token=abc')).toMatchObject({
      ok: false,
      code: 'DENIED_SECRET',
    });
    expect(validatePublicHttpUrl('https://example.com/?q=sk-abcdefgh')).toMatchObject({
      ok: false,
      code: 'DENIED_SECRET',
    });
    expect(validatePublicHttpUrl('not a url')).toMatchObject({
      ok: false,
      code: 'INVALID_REQUEST',
    });
  });
});

describe('Interface browser client', () => {
  it('captures markdown and strips query from the returned URL', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const client = createInterfaceBrowserClient({
      baseUrl: 'http://127.0.0.1:9222',
      token: 'local-test-token',
      resolveHostname: async () => ['93.184.216.34'],
      now: () => '2027-01-01T00:00:00.000Z',
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response('# Hello', {
          status: 200,
          headers: { 'content-type': 'text/markdown' },
        });
      }) as typeof fetch,
    });
    const check = validatePublicHttpUrl('https://example.com/page?q=hello');
    if (!check.ok) throw new Error('url should be valid');
    const result = await client.capture({ url: check.url, mode: 'markdown' });
    expect(result).toMatchObject({
      ok: true,
      mode: 'markdown',
      text: '# Hello',
      url: 'https://example.com/page',
      secretsSerialized: false,
    });
    expect(calls[0].url).toBe('http://127.0.0.1:9222/v1/markdown');
    expect(calls[0].init?.headers).toMatchObject({ authorization: 'Bearer local-test-token' });
  });

  it('returns screenshot base64 and rejects non-image responses', async () => {
    const client = createInterfaceBrowserClient({
      baseUrl: 'http://127.0.0.1:9222',
      resolveHostname: async () => ['93.184.216.34'],
      fetchImpl: (async () =>
        new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        })) as typeof fetch,
    });
    const url = new URL('https://example.com/');
    const shot = await client.screenshot({ url });
    expect(shot).toMatchObject({
      ok: true,
      mimeType: 'image/png',
      bytes: 4,
      secretsSerialized: false,
    });
    if (shot.ok) expect(Buffer.from(shot.imageBase64, 'base64').length).toBe(4);

    const bad = createInterfaceBrowserClient({
      baseUrl: 'http://127.0.0.1:9222',
      resolveHostname: async () => ['93.184.216.34'],
      fetchImpl: (async () =>
        new Response('<html>no</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })) as typeof fetch,
    });
    expect(await bad.screenshot({ url })).toMatchObject({
      ok: false,
      code: 'BROWSER_UPSTREAM_ERROR',
    });
  });

  it('reports DARK when the service is down', async () => {
    const client = createInterfaceBrowserClient({
      fetchImpl: (async () => {
        throw new Error('connect ECONNREFUSED');
      }) as typeof fetch,
      now: () => '2027-01-01T00:00:00.000Z',
    });
    expect(await client.getStatus()).toMatchObject({
      service: 'blood-browser',
      health: 'DARK',
      secretsSerialized: false,
    });
  });
});

describe('DNS rebinding guard', () => {
  it('classifies private and public IP addresses', () => {
    for (const bad of [
      '127.0.0.1',
      '10.1.2.3',
      '100.64.0.1',
      '169.254.169.254',
      '192.168.0.1',
      '::1',
      'fe80::1',
      'fd00::1',
      '::ffff:127.0.0.1',
    ]) {
      expect(isPrivateAddress(bad), bad).toBe(true);
    }
    expect(isPrivateAddress('93.184.216.34')).toBe(false);
    expect(isPrivateAddress('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);
  });

  it('blocks a public-looking hostname that resolves to a private address', async () => {
    let fetched = 0;
    const client = createInterfaceBrowserClient({
      baseUrl: 'http://127.0.0.1:9222',
      resolveHostname: async () => ['127.0.0.1'],
      fetchImpl: (async () => {
        fetched += 1;
        return new Response('# should not fetch', { status: 200 });
      }) as typeof fetch,
    });
    const url = new URL('https://rebind.example.com/');
    const cap = await client.capture({ url, mode: 'markdown' });
    expect(cap).toMatchObject({ ok: false, status: 403, code: 'DENIED_POLICY' });
    expect(await client.screenshot({ url })).toMatchObject({
      ok: false,
      status: 403,
      code: 'DENIED_POLICY',
    });
    expect(fetched).toBe(0);
  });

  it('fails closed when DNS resolution fails or returns mixed private addresses', async () => {
    const failure = createInterfaceBrowserClient({
      baseUrl: 'http://127.0.0.1:9222',
      resolveHostname: async () => {
        throw new Error('ENOTFOUND');
      },
      fetchImpl: (async () => new Response('x')) as typeof fetch,
    });
    expect(
      await failure.capture({ url: new URL('https://nope.example.com/'), mode: 'text' }),
    ).toMatchObject({
      ok: false,
      status: 403,
      code: 'DENIED_POLICY',
    });

    const mixed = createInterfaceBrowserClient({
      baseUrl: 'http://127.0.0.1:9222',
      resolveHostname: async () => ['93.184.216.34', '10.0.0.9'],
      fetchImpl: (async () => new Response('x')) as typeof fetch,
    });
    expect(
      await mixed.capture({ url: new URL('https://mixed.example.com/'), mode: 'text' }),
    ).toMatchObject({
      ok: false,
      status: 403,
      code: 'DENIED_POLICY',
    });
  });
});

describe('Interface browser router', () => {
  const app = express();
  app.use(express.json());
  const queued: unknown[] = [];
  const captureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-capture-'));
  app.use(
    '/v1/interface/browser',
    createInterfaceBrowserRouter({
      client: {
        getStatus: async () => ({
          service: 'blood-browser' as const,
          health: 'LIVE' as const,
          checkedAt: '2027-01-01T00:00:00.000Z',
          detail: 'health ok',
          secretsSerialized: false as const,
        }),
        capture: async ({ url, mode }) => ({
          ok: true as const,
          mode,
          url: `${url.origin}${url.pathname}`,
          capturedAt: '2027-01-01T00:00:00.000Z',
          durationMs: 12,
          bytes: 7,
          truncated: false,
          text: '# Hello',
          secretsSerialized: false as const,
        }),
        screenshot: async ({ url }) => ({
          ok: true as const,
          url: `${url.origin}${url.pathname}`,
          capturedAt: '2027-01-01T00:00:00.000Z',
          durationMs: 20,
          bytes: 4,
          mimeType: 'image/png',
          imageBase64: 'iVBORw==',
          secretsSerialized: false as const,
        }),
      },
      enqueue: (input) => {
        queued.push(input);
        return { accepted: true, event: { id: 'evt-9', createdAt: '2027-01-01T00:00:00.000Z' } };
      },
      tailnetGuard: false,
      captureDir,
    }),
  );

  async function request(
    routePath: string,
    init?: RequestInit,
  ): Promise<{ status: number; body: any }> {
    return new Promise((resolve, reject) => {
      const server = app.listen(0, async () => {
        try {
          const addr = server.address();
          const port = typeof addr === 'object' && addr ? addr.port : 0;
          const resp = await fetch(`http://127.0.0.1:${port}${routePath}`, init);
          const body = await resp.json();
          server.close(() => resolve({ status: resp.status, body }));
        } catch (err) {
          server.close(() => reject(err));
        }
      });
    });
  }

  it('returns service status', async () => {
    const res = await request('/v1/interface/browser/status');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      service: 'blood-browser',
      health: 'LIVE',
      secretsSerialized: false,
    });
  });

  it('blocks localhost and secret-like URLs with 400/403', async () => {
    const local = await request('/v1/interface/browser/capture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://127.0.0.1:3001/v1/interface/status' }),
    });
    expect(local.status).toBe(400);
    expect(local.body.code).toBe('DENIED_POLICY');

    const secret = await request('/v1/interface/browser/capture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com/?token=abc' }),
    });
    expect(secret.status).toBe(403);
    expect(secret.body.code).toBe('DENIED_SECRET');
  });

  it('captures, queues to CloudBrain outbox, and returns screenshots', async () => {
    const cap = await request('/v1/interface/browser/capture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: 'https://example.com/page?q=hello',
        mode: 'markdown',
        queueToCloudbrain: true,
      }),
    });
    expect(cap.status).toBe(200);
    expect(cap.body).toMatchObject({
      ok: true,
      text: '# Hello',
      url: 'https://example.com/page',
      queued: { queued: true, eventId: 'evt-9' },
      secretsSerialized: false,
    });
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      target: 'cybertronia',
      action: 'browser.capture',
      riskClass: 'low',
    });
    expect(fs.readdirSync(captureDir).some((name) => name.endsWith('.md'))).toBe(true);

    const shot = await request('/v1/interface/browser/screenshot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com/', fullPage: false }),
    });
    expect(shot.status).toBe(200);
    expect(shot.body).toMatchObject({ ok: true, mimeType: 'image/png', secretsSerialized: false });
  });
});
