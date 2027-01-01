// SPDX-License-Identifier: MIT

import express from 'express';
import { describe, expect, it } from 'vitest';
import { createInterfaceRouter, isLoopbackOrTailnetIp } from './interface_router';
import type { CloudBrainPort } from './interface_types';

function fakeCloudBrain(): CloudBrainPort {
  return {
    async getStatus() {
      return {
        l1: 'LIVE',
        l2: 'UNKNOWN',
        l3: 'LIVE',
        l4: 'UNKNOWN',
        authorityEpoch: 3,
        syncSequence: 8,
        generatedAt: '2026-12-31T00:00:00.000Z',
        secretsSerialized: false,
      };
    },
    async requestSync(reason: string) {
      return { requested: true, requestedAt: '2026-12-31T00:00:00.000Z', reason };
    },
  };
}

describe('Bifrost interface router', () => {
  it('allows only loopback and Tailscale client IPs', () => {
    expect(isLoopbackOrTailnetIp('127.0.0.1')).toBe(true);
    expect(isLoopbackOrTailnetIp('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopbackOrTailnetIp('::1')).toBe(true);
    expect(isLoopbackOrTailnetIp('100.64.0.10')).toBe(true);
    expect(isLoopbackOrTailnetIp('100.127.255.254')).toBe(true);
    expect(isLoopbackOrTailnetIp('10.0.0.5')).toBe(false);
    expect(isLoopbackOrTailnetIp('192.168.1.10')).toBe(false);
    expect(isLoopbackOrTailnetIp('203.0.113.9')).toBe(false);
  });

  const app = express();
  app.use(express.json());
  const queued: unknown[] = [];
  app.use(
    '/v1/interface',
    createInterfaceRouter({
      cloudbrain: fakeCloudBrain(),
      getServices: () => [
        { name: 'bifrost_sidecar', port: 8011, health: 'LIVE' },
        { name: 'go_router', port: 8077, health: 'LIVE' },
      ],
      getPeers: () => [
        {
          kind: 'edge-command-center',
          label: 'Edge <Center>',
          baseUrl: 'http://100.106.246.126:3010',
          health: 'LIVE',
          latencyMs: 5,
          checkedAt: '2026-12-31T00:00:00.000Z',
        },
      ],
      getRam: () => ({ usedMb: 512, totalMb: 16384 }),
      enqueue: (input) => {
        queued.push(input);
        return { accepted: true, event: { id: 'evt-1', createdAt: '2026-12-31T00:00:00.000Z' } };
      },
      enqueueSync: () => ({
        accepted: true,
        event: { id: 'sync-1', createdAt: '2026-12-31T00:00:00.000Z' },
      }),
      now: () => new Date('2026-12-31T00:00:00.000Z'),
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

  it('returns aggregated status without secrets', async () => {
    const res = await request('/v1/interface/status');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      schemaVersion: 'interface-node/1',
      nodeId: 'cybertronia',
      health: 'LIVE',
      secretsSerialized: false,
      ram: { usedMb: 512, ceilingMb: 4096, health: 'LIVE' },
    });
    expect(res.body.services).toHaveLength(2);
    expect(res.body.cloudbrain).toMatchObject({ l1: 'LIVE', l3: 'LIVE', secretsSerialized: false });
  });

  it('returns peer descriptors', async () => {
    const res = await request('/v1/interface/peers');
    expect(res.status).toBe(200);
    expect(res.body.peers[0]).toMatchObject({ kind: 'edge-command-center', health: 'LIVE' });
    expect(res.body.secretsSerialized).toBe(false);
  });

  it('returns CloudBrain tier status and sync metadata', async () => {
    const res = await request('/v1/interface/cloudbrain/status');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      schemaVersion: 'interface-node/1',
      nodeId: 'cybertronia',
      authorityEpoch: 3,
      syncSequence: 8,
      secretsSerialized: false,
      tiers: { l1: 'LIVE', l2: 'UNKNOWN', l3: 'LIVE', l4: 'UNKNOWN' },
    });
  });

  it('handles command status codes 202, 400, 403, and 428', async () => {
    const ok = await request('/v1/interface/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'edge-command-center',
        action: 'notify.send',
        riskClass: 'low',
        payload: { message: 'hello' },
      }),
    });
    expect(ok.status).toBe(202);
    expect(ok.body).toMatchObject({
      accepted: true,
      messageId: 'evt-1',
      secretsSerialized: false,
    });
    expect(queued).toHaveLength(1);

    const invalid = await request('/v1/interface/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'cybertronia' }),
    });
    expect(invalid.status).toBe(400);

    const denied = await request('/v1/interface/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'cybertronia',
        action: 'health.check',
        riskClass: 'read_only',
        payload: { token: 'abc' },
      }),
    });
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('DENIED_SECRET');

    const hitl = await request('/v1/interface/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'edge-command-center',
        action: 'device.reboot',
        riskClass: 'high',
      }),
    });
    expect(hitl.status).toBe(428);
    expect(hitl.body.code).toBe('HITL_REQUIRED');
  });

  it('rejects oversize payloads with 400 and queues sync requests with 202', async () => {
    const oversize = await request('/v1/interface/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'cybertronia',
        action: 'health.check',
        riskClass: 'read_only',
        payload: { blob: 'x'.repeat(17 * 1024) },
      }),
    });
    expect(oversize.status).toBe(400);

    const sync = await request('/v1/interface/cloudbrain/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'operator sync' }),
    });
    expect(sync.status).toBe(202);
    expect(sync.body).toMatchObject({
      queued: true,
      requested: true,
      messageId: 'sync-1',
      secretsSerialized: false,
    });
  });
});
