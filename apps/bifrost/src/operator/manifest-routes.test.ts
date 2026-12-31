// SPDX-License-Identifier: MIT

import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOperatorBff } from './bff';
import { OperatorTaskSnapshotSchema } from './contracts';
import type { EvidenceGate, EvidenceResult } from './evidence';
import { InMemoryEventStore } from './receipts';
import { getLease, issueLease, revokeLease, verifyManifest } from './sentinel';
import golden from './testdata/hub-evidence.json';

const [REF] = golden.manifest.requiredEvidence;
const PROVEN: EvidenceResult = {
  present: new Set([REF]),
  vfsOk: true,
  gideon: 'pass',
  problems: [],
};
let server: Server;
let url: string;
let checkEvidence: ReturnType<typeof vi.fn<EvidenceGate['check']>>;
let count = 0;

const manifest = (changes: object = {}) => ({
  ...golden.manifest,
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  oneTimeNonce: `nonce_${count++}`,
  ...changes,
});

async function post(path: string, body: unknown, token = 'test-token') {
  const res = await fetch(`${url}/v1/operator/effect-manifests${path}`, {
    method: 'POST',
    headers: { 'x-operator-token': token, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const decide = (decision: string) => post('/eff_live/decision', { decision });

beforeEach(async () => {
  vi.stubEnv('OPERATOR_SESSION_TOKEN', 'test-token');
  vi.stubEnv('OPERATOR_FIXTURE_TASK', '');
  checkEvidence = vi.fn<EvidenceGate['check']>(async () => PROVEN);
  const bff = createOperatorBff({
    store: new InMemoryEventStore(),
    verifyManifest,
    issueLease,
    revokeLease,
    now: () => new Date(),
    evidence: { gideonConnected: true, check: checkEvidence },
  });
  server = express().use(express.json()).use('/v1/operator', bff).listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('deciding on a registered change', () => {
  it('approves it once every check passes, and only once', async () => {
    expect((await post('', manifest())).status).toBe(201);
    const approved = await decide('approve');
    expect(approved).toMatchObject({ status: 200, body: { status: 'APPROVED' } });
    expect(approved.body.envelope.taskId).toBe(golden.manifest.taskId);
    expect((await decide('approve')).body.reasons).toEqual(['nonce_replayed']);
  });

  it('refuses a change nobody registered, without looking for evidence', async () => {
    expect(await decide('approve')).toMatchObject({
      status: 403,
      body: { status: 'BLOCKED', reasons: ['manifest_not_registered'] },
    });
    expect(checkEvidence).not.toHaveBeenCalled();
  });

  it('refuses when evidence stops checking out, even if it did when offered', async () => {
    await post('', manifest());
    expect((await post('/eff_live/evidence', {})).body.present).toEqual([REF]);
    checkEvidence.mockResolvedValue({
      present: new Set(),
      vfsOk: false,
      gideon: 'pending',
      problems: ['down'],
    });
    expect((await decide('approve')).body).toEqual({
      status: 'BLOCKED',
      reasons: ['required_evidence_missing', 'gideon_verdict_not_pass', 'vfs_evidence_not_ok'],
      problems: ['down'],
    });
  });

  it('keeps a denial final, also when it lands during an approval', async () => {
    await post('', manifest());
    checkEvidence.mockImplementationOnce(async () => {
      expect((await decide('deny')).status).toBe(200);
      return PROVEN;
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      expect((await decide('approve')).body.reasons).toEqual(['manifest_denied']);
    }
  });
});

describe('what the console shows', () => {
  const snapshot = async (taskId = golden.manifest.taskId) => {
    const headers = { 'x-operator-token': 'test-token' };
    const res = await fetch(`${url}/v1/operator/tasks/${taskId}/snapshot`, { headers });
    return OperatorTaskSnapshotSchema.parse(await res.json());
  };

  it('follows a change from registration to denial, and ends its lease', async () => {
    expect((await snapshot()).approval).toEqual({ state: 'NO_PENDING_CHANGE' });
    const registered = manifest();
    await post('', registered);
    expect((await snapshot()).approval).toEqual({
      state: 'APPROVAL_REQUIRED',
      manifest: registered,
    });
    const { leaseId } = (await decide('approve')).body.lease;
    expect(getLease(leaseId)).toBeDefined();
    const approved = await snapshot();
    expect(approved).toMatchObject({ approval: { state: 'APPROVED' }, integrity: 'verified' });
    expect(approved.receipts.map((r) => r.kind)).toEqual(['decision.approved']);
    await decide('deny');
    expect((await snapshot()).approval.state).toBe('DENIED');
    expect(getLease(leaseId)).toBeUndefined();
  });

  it('never shows invented work, and keeps tasks apart', async () => {
    await post('', manifest());
    expect(await snapshot()).toMatchObject({ intent: {}, taskGraph: [], diffs: [], tests: [] });
    expect((await snapshot('another')).approval).toEqual({ state: 'NO_PENDING_CHANGE' });
  });
});

describe('registering a change', () => {
  it('needs the operator token', async () => {
    expect((await post('', manifest(), 'wrong')).status).toBe(401);
    expect((await post('/eff_live/evidence', {}, 'wrong')).status).toBe(401);
  });

  it('will not swap the content behind an id', async () => {
    const original = manifest();
    expect((await post('', original)).status).toBe(201);
    expect((await post('', original)).status).toBe(201);
    expect((await post('', { ...original, allowedPaths: ['**'] })).status).toBe(409);
  });

  it.each([
    { requiredEvidence: [] },
    { requiredEvidence: ['trust me'] },
    { diffSha256: 'sha256:abc' },
    { expiresAt: new Date(0).toISOString() },
    { expiresAt: '2099-01-01T00:00:00Z' },
    { expiresAt: 'soon' },
    { manifestId: '../eff' },
    { command: 'rm -rf /' },
  ])('refuses %o', async (changes) => {
    expect((await post('', manifest(changes))).status).toBe(400);
  });

  it('takes only evidence the change asked for', async () => {
    await post('', manifest());
    const receiptId = golden.receipt.receiptId;
    const other = { receipts: [{ ref: 'receipt://other', receiptId }] };
    expect((await post('/eff_live/evidence', other)).status).toBe(400);
    const path = { receipts: [{ ref: REF, receiptId: '../../health' }] };
    expect((await post('/eff_live/evidence', path)).status).toBe(400);
    expect((await post('/nope/evidence', {})).status).toBe(404);
  });
});
