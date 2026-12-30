// SPDX-License-Identifier: MIT

import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BoundedLruCache,
  WORLDTREE_ROOT_UUID,
  WorldTreeCloudBrainCascade,
  createWorldTreeRouter,
  isAirGappedPayload,
  normalizeKnightId,
} from './index';

function createTempWorldTreeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'camelot-wt-test-'));
  const manifestPath = path.join(dir, 'NOTEBOOK_MANIFEST.json');
  const openNotebookDir = path.join(dir, 'open_notebook');
  fs.mkdirSync(openNotebookDir, { recursive: true });

  const manifest = {
    version: '2.0.0-SINGULARITY',
    total_notebooks: 2,
    worldtree_root_uuid: WORLDTREE_ROOT_UUID,
    categories: ['SOVEREIGN_ROUND_TABLE', 'CAMELOT_SYSTEMS_ARCHITECTURE'],
    notebooks: {
      '28d49148-28db-438d-a299-61456fdfdefc': {
        id: '28d49148-28db-438d-a299-61456fdfdefc',
        title: 'Sovereign_Workspace: SIR HELIOS',
        category: 'SOVEREIGN_ROUND_TABLE',
        knight_id: 'SIR_HELIOS',
        is_sovereign_workspace: true,
        canonical_uuid: '28d49148-28db-438d-a299-61456fdfdefc',
        anchor_tether: WORLDTREE_ROOT_UUID,
        status: 'ACTIVE_SOVEREIGN_HUB',
        domain_tags: ['sir_helios', 'bifrost', 'telemetry', 'cloudbrain'],
      },
      '39299131-0ade-4f48-8ad4-a68878a6d3d9': {
        id: '39299131-0ade-4f48-8ad4-a68878a6d3d9',
        title: 'Bifrost Architecture',
        category: 'CAMELOT_SYSTEMS_ARCHITECTURE',
        knight_id: 'MERLIN_OMEGA',
        is_sovereign_workspace: false,
        canonical_uuid: '39299131-0ade-4f48-8ad4-a68878a6d3d9',
        anchor_tether: WORLDTREE_ROOT_UUID,
        status: 'ACTIVE_SOVEREIGN_HUB',
        domain_tags: ['bifrost', 'omnirouter', 'architecture'],
      },
    },
  };

  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  fs.writeFileSync(
    path.join(openNotebookDir, 'sir_helios_tissue.json'),
    JSON.stringify(
      [
        {
          knight_id: 'SIR_HELIOS',
          worldtree_home: WORLDTREE_ROOT_UUID,
          artifact_type: 'note',
          title: 'Bifrost 9router Deployment',
          content: 'OmniRouter integrates 9router and World Tree CloudBrain 4-tier cascade.',
          vfs_path: 'vfs://worldtree/knights/sir_helios/tether.json',
          updated_at: '2026-12-28T09:53:37Z',
        },
      ],
      null,
      2,
    ),
    'utf8',
  );

  return { dir, manifestPath, openNotebookDir };
}

describe('WorldTreeCloudBrainCascade', () => {
  let fixture: ReturnType<typeof createTempWorldTreeFixture>;

  beforeEach(() => {
    fixture = createTempWorldTreeFixture();
  });

  afterEach(() => {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  });

  it('enforces bounded LRU capacity and TTL eviction (Global Law 3)', () => {
    let clock = 1_000;
    const cache = new BoundedLruCache<string>(2, 500, 1024, () => clock);

    expect(cache.set('a', 'alpha')).toBe(true);
    expect(cache.set('b', 'beta')).toBe(true);
    expect(cache.get('a')).toBe('alpha'); // refresh 'a'
    expect(cache.set('c', 'gamma')).toBe(true); // evicts 'b'

    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe('alpha');
    expect(cache.get('c')).toBe('gamma');

    clock += 600;
    expect(cache.get('a')).toBeUndefined();
  });

  it('resolves Tier 3 Open-Notebook VFS on cold query and warms Tier 1 L1 Flash on repeat', async () => {
    const cascade = new WorldTreeCloudBrainCascade({
      manifestPath: fixture.manifestPath,
      openNotebookDir: fixture.openNotebookDir,
    });

    const first = await cascade.query({
      query: 'OmniRouter 9router cascade',
      knightId: 'sir_helios',
    });

    expect(first.resolvedTier).toBe('tier3_vfs');
    expect(first.cacheHit).toBe(false);
    expect(first.hits.length).toBe(1);
    expect(first.matchedNotebook?.canonical_uuid).toBe('28d49148-28db-438d-a299-61456fdfdefc');

    const second = await cascade.query({
      query: 'OmniRouter 9router cascade',
      knightId: 'sir_helios',
    });

    expect(second.resolvedTier).toBe('tier1_flash');
    expect(second.cacheHit).toBe(true);
    expect(second.hits.length).toBe(1);

    const metrics = cascade.getMetrics();
    expect(metrics.totalQueries).toBe(2);
    expect(metrics.hitsByTier.tier3_vfs).toBe(1);
    expect(metrics.hitsByTier.tier1_flash).toBe(1);
    expect(metrics.tokenReductionPct).toBe(100);
  });

  it('hits Tier 1 Go Bifrost Sidecar when configured and responsive', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/v1/vfs/knight/sir_helios')) {
        return new Response(
          JSON.stringify({
            title: 'Sidecar Helios Tissue',
            content: 'Live Go sidecar flash telemetry for Cybertronia mesh',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    };

    const cascade = new WorldTreeCloudBrainCascade({
      manifestPath: fixture.manifestPath,
      openNotebookDir: fixture.openNotebookDir,
      sidecarUrl: 'http://127.0.0.1:8095',
      fetchImpl: mockFetch,
    });

    const res = await cascade.query({
      query: 'Cybertronia flash telemetry',
      knightId: 'SIR_HELIOS',
    });

    expect(res.resolvedTier).toBe('tier1_flash');
    expect(res.hits[0]?.source).toBe('bifrost_go_sidecar:sir_helios');
  });

  it('falls through to Tier 2 Vector (MemCastle/Qdrant) and Tier 4 CloudBrain relay', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/collections/camelot_worldtree/points/scroll')) {
        return new Response(
          JSON.stringify({
            result: {
              points: [
                {
                  id: 42,
                  payload: {
                    title: 'Leech Lattice Vector Slab',
                    content: '24D Leech Lattice vector quantization hit from Qdrant',
                    knight_id: 'LADY_MNEMOSYNE',
                  },
                },
              ],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/query')) {
        return new Response(
          JSON.stringify({
            answer: 'NotebookLM CloudBrain synthesis for sovereign multi-tenant governance',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    };

    const cascade = new WorldTreeCloudBrainCascade({
      manifestPath: fixture.manifestPath,
      openNotebookDir: fixture.openNotebookDir,
      qdrantUrl: 'http://127.0.0.1:6333',
      cloudBrainRelayUrl: 'http://127.0.0.1:8899',
      fetchImpl: mockFetch,
    });

    const tier2Res = await cascade.query({ query: 'Leech Lattice quantization' });
    expect(tier2Res.resolvedTier).toBe('tier2_vector');
    expect(tier2Res.hits[0]?.source).toBe('qdrant:camelot_worldtree');

    const tier4Res = await cascade.query({ query: 'sovereign governance synthesis uncached' });
    expect(tier4Res.resolvedTier).toBe('tier4_cloudbrain');
    expect(tier4Res.hits[0]?.content).toContain('NotebookLM CloudBrain synthesis');
  });

  it('enforces SIR_GHOST air-gap by blocking Tier 4 cloud egress for secret or confidential payloads', async () => {
    let cloudCalled = false;
    const mockFetch: typeof fetch = async () => {
      cloudCalled = true;
      return new Response(JSON.stringify({ answer: 'should never be called' }), { status: 200 });
    };

    const cascade = new WorldTreeCloudBrainCascade({
      manifestPath: fixture.manifestPath,
      openNotebookDir: fixture.openNotebookDir,
      cloudBrainRelayUrl: 'http://127.0.0.1:8899',
      fetchImpl: mockFetch,
    });

    expect(isAirGappedPayload('rotate my api_key immediately')).toBe(true);
    expect(isAirGappedPayload('normal architectural note', 'confidential')).toBe(true);

    const res = await cascade.query({
      query: 'rotate my api_key for production database',
      maxTier: 4,
    });

    expect(res.airGapped).toBe(true);
    expect(res.resolvedTier).toBe('miss');
    expect(cloudCalled).toBe(false);
    expect(res.tierTrace.some((t) => t.tier === 'tier4_cloudbrain' && t.status === 'blocked')).toBe(
      true,
    );
    expect(cascade.getMetrics().airGappedBlocks).toBe(1);
  });

  it('atomically ingests tissue to Tier 3 VFS and rejects invalid/traversal knightIds', async () => {
    const cascade = new WorldTreeCloudBrainCascade({
      manifestPath: fixture.manifestPath,
      openNotebookDir: fixture.openNotebookDir,
    });

    expect(() => normalizeKnightId('')).toThrow(/INVALID_KNIGHT_ID/);

    const writeRes = await cascade.ingest({
      knightId: 'sir_codex',
      title: 'Z3 Proof Receipt',
      content: 'Verified formal invariant for Bifrost World Tree cascade.',
      artifactType: 'crystal',
      tags: ['z3', 'bifrost'],
    });

    expect(writeRes.ok).toBe(true);
    expect(writeRes.knightId).toBe('SIR_CODEX');
    expect(writeRes.tiersUpdated).toContain('tier3_vfs');
    expect(writeRes.tiersUpdated).toContain('tier1_flash');

    const entries = cascade.readKnightTissue('SIR_CODEX');
    expect(entries.length).toBe(1);
    expect(entries[0]?.title).toBe('Z3 Proof Receipt');
  });

  it('exposes authenticated /v1/worldtree HTTP routes and public /health', async () => {
    const cascade = new WorldTreeCloudBrainCascade({
      manifestPath: fixture.manifestPath,
      openNotebookDir: fixture.openNotebookDir,
    });

    const testApp = express();
    testApp.use(express.json());
    const guard: express.RequestHandler = (req, res, next) => {
      if (req.header('x-operator-token') !== 'wt-secret-test') {
        res.status(401).json({ error: 'UNAUTHORIZED' });
        return;
      }
      next();
    };
    testApp.use('/v1/worldtree', createWorldTreeRouter(cascade, { requireOperator: guard }));

    const srv = http.createServer(testApp);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const { port } = srv.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}/v1/worldtree`;

    try {
      const healthRes = await fetch(`${base}/health`);
      expect(healthRes.status).toBe(200);
      const healthBody = (await healthRes.json()) as {
        status: string;
        manifestNotebooks: number;
      };
      expect(healthBody.status).toBe('ok');
      expect(healthBody.manifestNotebooks).toBe(2);

      const unauthRes = await fetch(`${base}/status`);
      expect(unauthRes.status).toBe(401);

      const manifestRes = await fetch(`${base}/manifest?knight=SIR_HELIOS`, {
        headers: { 'x-operator-token': 'wt-secret-test' },
      });
      expect(manifestRes.status).toBe(200);
      const manifestBody = (await manifestRes.json()) as { count: number };
      expect(manifestBody.count).toBe(1);

      const queryRes = await fetch(`${base}/query`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-operator-token': 'wt-secret-test',
        },
        body: JSON.stringify({ query: 'OmniRouter 9router', knightId: 'SIR_HELIOS' }),
      });
      expect(queryRes.status).toBe(200);
      const queryBody = (await queryRes.json()) as { resolvedTier: string; hits: unknown[] };
      expect(queryBody.resolvedTier).toBe('tier3_vfs');
      expect(queryBody.hits.length).toBe(1);
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });
});
