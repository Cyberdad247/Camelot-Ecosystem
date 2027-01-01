// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import {
  captureBrowserPage,
  fetchBloodCatalog,
  fetchBrowserStatus,
  screenshotBrowserPage,
} from './browserPreview';

describe('browser preview client', () => {
  it('posts capture requests to the adaptor and returns the parsed result', async () => {
    let seenUrl = '';
    let seenBody = '';
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      seenUrl = String(url);
      seenBody = String(init?.body ?? '');
      return new Response(
        JSON.stringify({
          ok: true,
          mode: 'markdown',
          url: 'https://example.com/page',
          capturedAt: '2027-01-01T00:00:00.000Z',
          durationMs: 10,
          bytes: 7,
          truncated: false,
          text: '# Hello',
          secretsSerialized: false,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const result = await captureBrowserPage(
      'http://127.0.0.1:3001',
      { url: 'https://example.com/page', mode: 'markdown', queueToCloudbrain: true },
      fetchImpl,
    );
    expect(result).toMatchObject({ ok: true, text: '# Hello', secretsSerialized: false });
    expect(seenUrl).toBe('http://127.0.0.1:3001/v1/interface/browser/capture');
    expect(JSON.parse(seenBody)).toMatchObject({
      url: 'https://example.com/page',
      mode: 'markdown',
      queueToCloudbrain: true,
    });
  });

  it('maps server errors and screenshots', async () => {
    const denied = (async () =>
      new Response(JSON.stringify({ code: 'DENIED_POLICY', message: 'blocked' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    expect(
      await captureBrowserPage(
        'http://127.0.0.1:3001',
        { url: 'http://127.0.0.1/', mode: 'text' },
        denied,
      ),
    ).toMatchObject({ ok: false, status: 400, code: 'DENIED_POLICY' });

    const shot = (async () =>
      new Response(
        JSON.stringify({
          ok: true,
          url: 'https://example.com/',
          capturedAt: '2027-01-01T00:00:00.000Z',
          durationMs: 20,
          bytes: 4,
          mimeType: 'image/png',
          imageBase64: 'iVBORw==',
          secretsSerialized: false,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )) as typeof fetch;
    expect(
      await screenshotBrowserPage('http://127.0.0.1:3001', { url: 'https://example.com/' }, shot),
    ).toMatchObject({ ok: true, mimeType: 'image/png' });
  });

  it('loads the awesome-blood catalog and rejects wrong schemas', async () => {
    const ok = (async () =>
      new Response(
        JSON.stringify({
          schemaVersion: 'blood-awesome/1',
          generatedAt: '2027-01-01T00:00:00.000Z',
          source: {
            repo: 'https://github.com/ExtraBinoss/awesome-blood',
            license: 'CC0-1.0',
            files: [],
          },
          totals: { parsedEntries: 3681, categories: 16, picks: 1 },
          categoryCounts: { Apps: 1 },
          picks: [
            {
              name: 'blood-browser',
              url: 'https://github.com/context-dot-dev/blood-browser',
              author: 'context-dot-dev',
              description: 'Headless browser',
              loc: 12000,
              category: 'Web apps',
            },
          ],
          note: 'metadata only',
          secretsSerialized: false,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )) as typeof fetch;
    expect(await fetchBloodCatalog('http://127.0.0.1:3001', ok)).toMatchObject({
      schemaVersion: 'blood-awesome/1',
      picks: [{ name: 'blood-browser' }],
    });

    const wrong = (async () =>
      new Response(JSON.stringify({ schemaVersion: 'other', picks: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    expect(await fetchBloodCatalog('http://127.0.0.1:3001', wrong)).toBeNull();
  });

  it('returns null status when the gateway is unreachable', async () => {
    const down = (async () => {
      throw new Error('connect ECONNREFUSED');
    }) as typeof fetch;
    expect(await fetchBrowserStatus('http://127.0.0.1:3001', down)).toBeNull();
  });
});
