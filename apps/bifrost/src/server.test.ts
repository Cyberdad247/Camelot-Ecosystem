// SPDX-License-Identifier: MIT

import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import golden from './operator/testdata/hub-evidence.json';

// Iron Gate Test B (verification.md §2.B) — Live WebSocket Synchronization.
// Connect a mock client and assert the gateway transmits a STATE_UPDATE frame
// carrying valid unified business metrics. No DB is contacted (no command sent).

let server: Server;
let wss: import('ws').WebSocketServer;
let url: string;

beforeAll(async () => {
  // Bind a dedicated test port (server.ts treats 0 as falsy → use a real one).
  process.env.PORT = '34117';
  process.env.OPERATOR_SESSION_TOKEN = 'gateway-test-token';
  const mod = await import('./server');
  server = mod.server;
  wss = mod.wss;
  if (!server.listening) {
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  }
  const addr = server.address() as AddressInfo;
  url = `ws://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  for (const client of wss.clients) client.terminate();
  wss.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('Bifrost WebSocket gateway', () => {
  it('rejects anonymous signing requests before processing the body', async () => {
    const response = await fetch(`${url.replace(/^ws/, 'http')}/api/bifrost/issue`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ actionId: 'KBA_AUDIT_AB' }),
    });
    expect(response.status).toBe(401);
  });
  it('refuses operator approvals until evidence services and Gideon are set up', async () => {
    const operator = `${url.replace(/^ws/, 'http')}/v1/operator/effect-manifests`;
    const headers = { 'content-type': 'application/json', 'x-operator-token': 'gateway-test-token' };
    const post = (path: string, body: unknown) =>
      fetch(`${operator}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    expect((await post('', { ...golden.manifest, expiresAt })).status).toBe(201);
    const response = await post('/eff_live/decision', { decision: 'approve' });
    expect(response.status).toBe(403);
    // Each check blocks on its own, so connecting Gideon alone can't open approvals.
    expect(await response.json()).toMatchObject({
      status: 'BLOCKED',
      reasons: ['required_evidence_missing', 'gideon_verdict_not_pass', 'vfs_evidence_not_ok'],
    });
  });
  it('rejects anonymous mesh telemetry requests', async () => {
    const response = await fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/mesh/nodes`,
    );

    expect(response.status).toBe(503);
  });

  it('rejects anonymous ecosystem triage requests', async () => {
    const response = await fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/triage`,
    );

    expect(response.status).toBe(503);
  });

  it('serves the upstream health contract', async () => {
    const response = await fetch(`${url.replace(/^ws/, 'http')}/health`);
    const body = (await response.json()) as {
      status: string;
      clients: number;
      helios: boolean;
    };

    expect(response.status).toBe(200);
    expect(body.status).toBe('ok');
    expect(Number.isInteger(body.clients)).toBe(true);
    expect(typeof body.helios).toBe('boolean');
  });

  it('transmits a STATE_UPDATE with valid metrics on connect', async () => {
    const ws = new WebSocket(url, { headers: { 'x-operator-token': 'gateway-test-token' } });

    const frame = await new Promise<{ type: string; payload: Record<string, unknown> }>(
      (resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('no STATE_UPDATE within 4s')), 4000);
        ws.on('message', (data) => {
          clearTimeout(timer);
          resolve(JSON.parse(data.toString()));
        });
        ws.on('error', reject);
      },
    );
    ws.close();

    expect(frame.type).toBe('STATE_UPDATE');
    expect(typeof frame.payload.portfolioValuation).toBe('number');
    expect(frame.payload.portfolioValuation).toBe(14_200_000);
    expect(typeof frame.payload.updatedAt).toBe('string');
  });

  it('supports HiveIDE/VFS SUBSCRIBE and UNSUBSCRIBE topic control frames', async () => {
    const ws = new WebSocket(url, { headers: { 'x-operator-token': 'gateway-test-token' } });

    const frames: Array<{ type: string; payload: { topics?: string[] } }> = [];
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for SUBSCRIBED')), 4000);
      ws.on('message', (data) => {
        const parsed = JSON.parse(data.toString());
        frames.push(parsed);
        if (frames.length === 1 && parsed.type === 'STATE_UPDATE') {
          ws.send(
            JSON.stringify({
              type: 'SUBSCRIBE',
              topics: ['vfs://worldtree/knights/inspira', 'ast://workspace/main'],
            }),
          );
        } else if (frames.length === 2 && parsed.type === 'SUBSCRIBED') {
          ws.send(JSON.stringify({ type: 'UNSUBSCRIBE', topics: ['ast://workspace/main'] }));
        } else if (frames.length === 3 && parsed.type === 'SUBSCRIBED') {
          clearTimeout(timer);
          resolve();
        }
      });
      ws.on('error', reject);
    });
    ws.close();

    expect(frames[1].payload.topics).toContain('vfs://worldtree/knights/inspira');
    expect(frames[1].payload.topics).toContain('ast://workspace/main');
    expect(frames[2].payload.topics).toContain('vfs://worldtree/knights/inspira');
    expect(frames[2].payload.topics).not.toContain('ast://workspace/main');
  });

  it('provisions a tenant via /v1/tenants and namespaces WS topics per realm', async () => {
    const base = url.replace(/^ws/, 'http');
    const createRes = await fetch(`${base}/v1/tenants`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-operator-token': 'gateway-test-token',
      },
      body: JSON.stringify({
        realm: 'headartworks-test',
        name: 'Head Artworks Test',
        tier: 'sovereign',
        ramCeilingMb: 512,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { realm: string; keyConfigured: boolean };
    expect(created.realm).toBe('headartworks-test');
    expect(created.keyConfigured).toBe(true);
    expect('signingSecret' in created).toBe(false);

    const ws = new WebSocket(url, { headers: { 'x-operator-token': 'gateway-test-token' } });
    const ack = await new Promise<{ type: string; payload: { realm?: string; topics?: string[] } }>(
      (resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timed out')), 4000);
        ws.on('message', (data) => {
          const parsed = JSON.parse(data.toString());
          if (parsed.type === 'STATE_UPDATE') {
            ws.send(
              JSON.stringify({
                type: 'SUBSCRIBE',
                realm: 'headartworks-test',
                topics: ['vfs://storefront'],
              }),
            );
          } else if (parsed.type === 'SUBSCRIBED') {
            clearTimeout(timer);
            resolve(parsed);
          }
        });
        ws.on('error', reject);
      },
    );
    ws.close();
    expect(ack.payload.realm).toBe('headartworks-test');
    expect(ack.payload.topics).toContain('tenant:headartworks-test:vfs://storefront');
  });

  it('exposes the 9router health probe contract at /api/bifrost/9router/health', async () => {
    const base = url.replace(/^ws/, 'http');
    const res = await fetch(`${base}/api/bifrost/9router/health`);
    expect([200, 503]).toContain(res.status);
    const body = (await res.json()) as {
      endpoint: string;
      keyConfigured: boolean;
      health: { provider: string; nodeId: string; status: string };
    };
    expect(body.endpoint).toMatch(/^https?:\/\//);
    expect(typeof body.keyConfigured).toBe('boolean');
    expect(body.health.provider).toBe('9router');
    expect(body.health.nodeId).toBe('nine-router-20128');
  });

  it('exposes the OmniRouter registry with 9router wired at /v1/inference/registry', async () => {
    const base = url.replace(/^ws/, 'http');
    const res = await fetch(`${base}/v1/inference/registry`, {
      headers: { 'x-operator-token': 'gateway-test-token' },
    });
    expect(res.status).toBe(200);
    const snap = (await res.json()) as {
      nodes: Array<{ provider: string; nodeId: string }>;
      aliases: Array<{ alias: string }>;
    };
    expect(snap.nodes.some((n) => n.provider === '9router')).toBe(true);
    expect(snap.aliases.some((a) => a.alias === 'code.primary')).toBe(true);
    expect(snap.aliases.some((a) => a.alias === 'local.small.chat')).toBe(true);
  });
});
