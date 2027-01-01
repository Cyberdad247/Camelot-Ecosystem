// SPDX-License-Identifier: MIT

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { describe, expect, it } from 'vitest';
import { createInterfaceBloodCatalogRouter, loadBloodCatalog } from './interfaceBloodCatalog';

function makeCatalog(): Record<string, unknown> {
  return {
    schemaVersion: 'blood-awesome/1',
    generatedAt: '2027-01-01T00:00:00.000Z',
    source: { repo: 'https://github.com/ExtraBinoss/awesome-blood', license: 'CC0-1.0', files: [] },
    totals: { parsedEntries: 3681, categories: 16, picks: 1 },
    categoryCounts: { Apps: 100 },
    picks: [
      {
        name: 'blood-browser',
        url: 'https://github.com/context-dot-dev/blood-browser',
        author: 'context-dot-dev',
        description: 'Headless browser written in Blood',
        loc: 12000,
        category: 'Web apps',
        relevance: 15,
      },
    ],
    note: 'metadata only',
  };
}

describe('Interface Blood catalog router', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blood-catalog-'));
  const catalogPath = path.join(dir, 'catalog.json');
  fs.writeFileSync(catalogPath, JSON.stringify(makeCatalog()), 'utf8');

  const app = express();
  app.use(
    '/v1/interface/blood',
    createInterfaceBloodCatalogRouter({ catalogPath, tailnetGuard: false }),
  );

  async function request(routePath: string): Promise<{ status: number; body: any }> {
    return new Promise((resolve, reject) => {
      const server = app.listen(0, async () => {
        try {
          const addr = server.address();
          const port = typeof addr === 'object' && addr ? addr.port : 0;
          const resp = await fetch(`http://127.0.0.1:${port}${routePath}`);
          const body = await resp.json();
          server.close(() => resolve({ status: resp.status, body }));
        } catch (err) {
          server.close(() => reject(err));
        }
      });
    });
  }

  it('loads and serves the catalog picks without secrets', async () => {
    const res = await request('/v1/interface/blood/catalog');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      schemaVersion: 'blood-awesome/1',
      totals: { parsedEntries: 3681, picks: 1 },
      secretsSerialized: false,
    });
    expect(res.body.picks[0]).toMatchObject({
      name: 'blood-browser',
      url: 'https://github.com/context-dot-dev/blood-browser',
    });
    expect(res.body.picks[0].relevance).toBeUndefined();
  });

  it('returns 503 when the catalog is missing or invalid', async () => {
    expect(loadBloodCatalog(path.join(dir, 'missing.json'))).toBeNull();
    const badPath = path.join(dir, 'bad.json');
    fs.writeFileSync(badPath, '{"schemaVersion":"wrong"}', 'utf8');
    const badApp = express();
    badApp.use(
      '/v1/interface/blood',
      createInterfaceBloodCatalogRouter({ catalogPath: badPath, tailnetGuard: false }),
    );
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = badApp.listen(0, () => resolve(s));
    });
    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const resp = await fetch(`http://127.0.0.1:${port}/v1/interface/blood/catalog`);
      expect(resp.status).toBe(503);
      expect(await resp.json()).toMatchObject({ code: 'CATALOG_UNAVAILABLE' });
    } finally {
      server.close();
    }
  });
});
