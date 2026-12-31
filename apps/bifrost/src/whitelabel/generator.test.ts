// SPDX-License-Identifier: MIT

import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TenantRegistry } from '../tenants';
import {
  WORLDTREE_ROOT_UUID,
  WorldTreeCloudBrainCascade,
  checkNotebookLmCookieHealth,
} from '../worldtree/index';
import { createTenantRateLimitGuard, createTenantRealmAuthGuard } from './edge-guard';
import { WhiteLabelEnterpriseGenerator, createWhiteLabelRouter } from './generator';

describe('Living Camelot-OS VMAX White-Label Enterprise Generator', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'camelot-vmax-wl-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('provisions isolated tenant, generates branded PWA + CSS tokens, and scaffolds Open-Notebook VFS tissue', async () => {
    const registry = new TenantRegistry();
    const cascade = new WorldTreeCloudBrainCascade({
      openNotebookDir: path.join(tmpDir, 'open_notebook'),
      manifestPath: path.join(tmpDir, 'missing.json'),
    });
    const generator = new WhiteLabelEnterpriseGenerator(registry, cascade, 'test-wl-key');

    const bundle = await generator.generate({
      realm: 'headartworks-lux',
      brandName: 'Head Artworks Luxury',
      domain: 'headartworks.com',
      blueprintId: 'luxury-commerce',
      theme: {
        primaryHex: '#D4AF37',
        accentHex: '#00F0FF',
      },
    });

    expect(bundle.realm).toBe('headartworks-lux');
    expect(bundle.tenant.tier).toBe('sovereign');
    expect(bundle.tenant.ramCeilingMb).toBeLessThanOrEqual(4096);
    expect(bundle.tenant.keyConfigured).toBe(true);
    expect(bundle.alexandriaSeal).toMatch(/^ALEX-[0-9A-F]{24}$/);
    expect(bundle.decentralizedTopology.wsNamespace).toBe('tenant:headartworks-lux:vmax');
    expect(bundle.decentralizedTopology.worldTreeRootUuid).toBe(WORLDTREE_ROOT_UUID);
    expect(bundle.themeTokens.cssVariables).toContain('--vmax-primary: #D4AF37;');
    expect(bundle.pwaManifest.display).toBe('standalone');

    // Verify Open-Notebook VFS tenant tissue was scaffolded atomically
    const tissue = cascade.readKnightTissue('TENANT_HEADARTWORKS_LUX');
    expect(tissue.length).toBe(1);
    expect(tissue[0]?.title).toContain('VMAX_WHITELABEL_GENESIS');
  });

  it('exposes /v1/whitelabel/blueprints publicly and gates /generate + /realms behind operator auth', async () => {
    const registry = new TenantRegistry();
    const cascade = new WorldTreeCloudBrainCascade({
      openNotebookDir: path.join(tmpDir, 'open_notebook'),
      manifestPath: path.join(tmpDir, 'missing.json'),
    });
    const generator = new WhiteLabelEnterpriseGenerator(registry, cascade);

    const app = express();
    app.use(express.json());
    const guard: express.RequestHandler = (req, res, next) => {
      if (req.header('x-operator-token') !== 'vmax-secret') {
        res.status(401).json({ error: 'UNAUTHORIZED' });
        return;
      }
      next();
    };
    app.use('/v1/whitelabel', createWhiteLabelRouter(generator, { requireOperator: guard }));

    const srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const { port } = srv.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}/v1/whitelabel`;

    try {
      const bpRes = await fetch(`${base}/blueprints`);
      expect(bpRes.status).toBe(200);
      const bpBody = (await bpRes.json()) as { count: number };
      expect(bpBody.count).toBe(3);

      const unauthRes = await fetch(`${base}/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ realm: 'acme', brandName: 'Acme Corp' }),
      });
      expect(unauthRes.status).toBe(401);

      const genRes = await fetch(`${base}/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-operator-token': 'vmax-secret' },
        body: JSON.stringify({
          realm: 'invisioned-ent',
          brandName: 'Invisioned Enterprise',
          blueprintId: 'sovereign-enterprise',
        }),
      });
      expect(genRes.status).toBe(201);
      const genBody = (await genRes.json()) as { realm: string; alexandriaSeal: string };
      expect(genBody.realm).toBe('invisioned-ent');
      expect(genBody.alexandriaSeal).toMatch(/^ALEX-/);

      const getRes = await fetch(`${base}/realms/invisioned-ent`, {
        headers: { 'x-operator-token': 'vmax-secret' },
      });
      expect(getRes.status).toBe(200);
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it('enforces per-tenant rate limiting, realm API key auth, and Tier 4 cookie-expiry watchdog', async () => {
    // 1. Cookie Watchdog: healthy, expiring soon, expired
    const nowMs = Date.parse('2026-12-29T08:00:00Z');
    const cookiePath = path.join(tmpDir, 'storage_state.json');
    fs.writeFileSync(
      cookiePath,
      JSON.stringify({
        cookies: [
          { name: 'SID', value: 'redacted', expires: Math.floor((nowMs + 48 * 3600_000) / 1000) },
          {
            name: '__Secure-1PSID',
            value: 'redacted',
            expires: Math.floor((nowMs + 12 * 3600_000) / 1000),
          },
        ],
      }),
      'utf8',
    );
    const soon = checkNotebookLmCookieHealth({ storagePath: cookiePath, nowMs });
    expect(soon.status).toBe('EXPIRING_SOON');
    expect(soon.alertRecommended).toBe(true);
    expect(soon.hoursRemaining).toBe(12);

    // 2. Per-tenant rate limiter + constant-time realm auth guard
    const registry = new TenantRegistry();
    registry.provision({ realm: 'acme-ent', name: 'Acme Enterprise', tier: 'sovereign' });
    const secret = registry.getSigningSecret('acme-ent') as string;

    const app = express();
    app.get(
      '/edge/:realm',
      createTenantRateLimitGuard({ maxRequestsPerWindow: 2, windowMs: 60_000 }),
      createTenantRealmAuthGuard(registry),
      (_req, res) => res.status(200).json({ ok: true }),
    );
    const srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const { port } = srv.address() as AddressInfo;
    const target = `http://127.0.0.1:${port}/edge/acme-ent`;

    try {
      const bad = await fetch(target, { headers: { authorization: 'Bearer wrong-key' } });
      expect(bad.status).toBe(401);

      const ok1 = await fetch(target, { headers: { authorization: `Bearer ${secret}` } });
      expect(ok1.status).toBe(200);

      const limited = await fetch(target, { headers: { authorization: `Bearer ${secret}` } });
      expect(limited.status).toBe(429);
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });
});
