import { describe, expect, it } from 'vitest';
import { createExcaliburApiApp } from './apiApp';

describe('Excalibur edge interface-node adapter', () => {
  const app = createExcaliburApiApp();

  async function requestJson(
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

  it('returns a read-only edge status descriptor without serialized secrets', async () => {
    const res = await requestJson('/api/interface/status');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      schemaVersion: 'interface-node/1',
      nodeId: 'edge-command-center',
      secretsSerialized: false,
    });
    expect(typeof res.body.uptimeSec).toBe('number');
    expect(res.body.voice).toHaveProperty('orbConfigured');
    expect(res.body.voice).toHaveProperty('uplinkConfigured');
    expect(res.body.ram.ceilingMb).toBe(4096);
  });

  it('accepts an allowlisted low-risk command with 202', async () => {
    const res = await requestJson('/api/interface/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'edge-command-center',
        action: 'notify.send',
        riskClass: 'low',
        payload: { message: 'hello' },
      }),
    });
    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({
      accepted: true,
      target: 'edge-command-center',
      action: 'notify.send',
      secretsSerialized: false,
    });
    expect(typeof res.body.messageId).toBe('string');
  });

  it('requires HITL approval for high-risk commands', async () => {
    const base = {
      target: 'edge-command-center',
      action: 'device.reboot',
      riskClass: 'high',
    };
    const blocked = await requestJson('/api/interface/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(base),
    });
    expect(blocked.status).toBe(428);
    expect(blocked.body.code).toBe('HITL_REQUIRED');

    const approved = await requestJson('/api/interface/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...base, approvalToken: 'operator-approval-1' }),
    });
    expect(approved.status).toBe(202);
  });

  it('denies secret-like payloads, denied actions, and wrong targets with 403', async () => {
    const secret = await requestJson('/api/interface/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'edge-command-center',
        action: 'notify.send',
        riskClass: 'low',
        payload: { token: 'abc' },
      }),
    });
    expect(secret.status).toBe(403);
    expect(secret.body.code).toBe('DENIED_SECRET');

    const deniedAction = await requestJson('/api/interface/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'edge-command-center',
        action: 'auto_deploy',
        riskClass: 'low',
      }),
    });
    expect(deniedAction.status).toBe(403);
    expect(deniedAction.body.code).toBe('DENIED_POLICY');

    const wrongTarget = await requestJson('/api/interface/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'cybertronia',
        action: 'health.check',
        riskClass: 'read_only',
      }),
    });
    expect(wrongTarget.status).toBe(403);
  });

  it('rejects invalid and oversized payloads with 400', async () => {
    const invalid = await requestJson('/api/interface/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'edge-command-center' }),
    });
    expect(invalid.status).toBe(400);

    const oversized = await requestJson('/api/interface/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: 'edge-command-center',
        action: 'notify.send',
        riskClass: 'low',
        payload: { blob: 'x'.repeat(17 * 1024) },
      }),
    });
    expect(oversized.status).toBe(400);
  });
});
