// SPDX-License-Identifier: MIT

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createInterfaceOutbox } from './interfaceOutbox';

function tempOutbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'interface-outbox-'));
  const filePath = path.join(dir, 'outbox.ndjson');
  return { dir, filePath };
}

describe('Interface outbox', () => {
  it('rejects oversize events and secret-like keys', () => {
    const { dir, filePath } = tempOutbox();
    const outbox = createInterfaceOutbox({ filePath, maxEventBytes: 128 });
    const big = outbox.enqueue({
      target: 'cybertronia',
      action: 'cloudbrain.sync',
      riskClass: 'low',
      payload: { reason: 'x'.repeat(200) },
    });
    expect(big).toMatchObject({ accepted: false, code: 'PAYLOAD_TOO_LARGE' });

    const secret = outbox.enqueue({
      target: 'edge-command-center',
      action: 'notify.send',
      riskClass: 'low',
      payload: { token: 'abc' },
    });
    expect(secret).toMatchObject({ accepted: false, code: 'DENIED_SECRET' });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('persists offline queued events across instances', () => {
    const { dir, filePath } = tempOutbox();
    const first = createInterfaceOutbox({ filePath });
    const result = first.enqueue({
      target: 'laptop-server',
      action: 'voice.route',
      riskClass: 'low',
      payload: { text: 'hello' },
    });
    expect(result.accepted).toBe(true);

    const second = createInterfaceOutbox({ filePath });
    const pending = second.listPending();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      target: 'laptop-server',
      action: 'voice.route',
      state: 'queued',
    });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('keeps queued events on hub failure and drains only after success metadata', async () => {
    const { dir, filePath } = tempOutbox();
    const outbox = createInterfaceOutbox({ filePath });
    const queued = outbox.enqueue({
      target: 'cybertronia',
      action: 'cloudbrain.sync',
      riskClass: 'low',
    });
    expect(queued.accepted).toBe(true);

    const failed = await outbox.drain(async () => {
      throw new Error('hub offline');
    });
    expect(failed).toMatchObject({ drained: 0, failed: 1, remaining: 1 });
    expect(outbox.listPending()[0].attempts).toBe(1);

    const drained = await outbox.drain(async () => ({ authorityEpoch: 4, syncSequence: 9 }));
    expect(drained).toMatchObject({ drained: 1, failed: 0, remaining: 0 });
    const raw = fs.readFileSync(filePath, 'utf8');
    expect(raw).toContain('"state":"drained"');
    expect(raw).toContain('"authorityEpoch":4');
    expect(raw).toContain('"syncSequence":9');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('queues bounded sync requests', () => {
    const { dir, filePath } = tempOutbox();
    const outbox = createInterfaceOutbox({ filePath });
    const result = outbox.enqueueSyncRequest('operator sync');
    expect(result.accepted).toBe(true);
    expect(outbox.listPending()[0]).toMatchObject({
      action: 'cloudbrain.sync',
      payload: { reason: 'operator sync' },
    });
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
