// SPDX-License-Identifier: MIT

import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sha256Hex } from './chain';
import { evidenceGateFrom } from './evidence';
import { ManifestRegistry, type RegisteredManifest } from './manifests';
import golden from './testdata/hub-evidence.json';

const { receipt, attestation, gideon, keys, manifest } = golden;
const [REF] = manifest.requiredEvidence;
const NOW = new Date(attestation.timestamp);

/** A stand-in ledger, so tests can serve altered receipts. */
let ledger: Server;
let ledgerUrl: string;
let served: { status: number; body: unknown };

beforeAll(async () => {
  ledger = createServer((_req, res) => {
    res.writeHead(served.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(served.body));
  }).listen(0);
  await new Promise<void>((resolve) => ledger.once('listening', () => resolve()));
  ledgerUrl = `http://127.0.0.1:${(ledger.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => ledger.close(() => resolve())));
beforeEach(() => {
  served = { status: 200, body: receipt };
});

function env(changes: Record<string, string | undefined> = {}) {
  return {
    CAMELOT_RECEIPT_URL: ledgerUrl,
    CAMELOT_RECEIPT_PUBLIC_KEY: keys.receipt,
    CAMELOT_VFS_PUBLIC_KEY: keys.vfs,
    CAMELOT_GIDEON_PUBLIC_KEY: keys.gideon,
    CAMELOT_AUTHORITY_EPOCH: '4',
    ...changes,
  };
}

function entry(): RegisteredManifest {
  const result = new ManifestRegistry().register(manifest, NOW);
  if (!result.ok) throw new Error(result.error);
  result.entry.receiptIds.set(REF, receipt.receiptId);
  result.entry.vfsAttestation = attestation;
  result.entry.gideon = gideon;
  return result.entry;
}

const check = (target = entry(), settings = env(), now = NOW) =>
  evidenceGateFrom(settings).check(target, now);

/** Signs like the ledger does, with a key of our own choosing. */
function resign(changes: object, privateKey = generateKeyPairSync('ed25519').privateKey) {
  const altered = { ...receipt, ...changes, receiptHash: '', signature: '' };
  const receiptHash = sha256Hex(JSON.stringify(altered));
  const signature = sign(null, Buffer.from(receiptHash), privateKey).toString('hex');
  return { ...altered, receiptHash, signature: `ed25519:${signature}` };
}

describe('evidence signed by the real hub services', () => {
  it('is accepted', async () => {
    expect(entry().manifestHash).toBe(golden.manifestHash);
    expect(await check()).toEqual({
      present: new Set([REF]),
      vfsOk: true,
      gideon: 'pass',
      problems: [],
    });
  });

  it('follows the signed epoch certificate, and only that one', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'epoch-')), 'epoch.json');
    const signed = { CAMELOT_EPOCH_CERTIFICATE_PATH: path, CAMELOT_EPOCH_PUBLIC_KEY: keys.epoch };
    writeFileSync(path, JSON.stringify(golden.epochCertificate));
    expect((await check(entry(), env(signed))).problems).toEqual([]);

    writeFileSync(path, JSON.stringify({ ...golden.epochCertificate, reason: 'edited' }));
    const forged = await check(entry(), env(signed));
    expect(forged).toMatchObject({ vfsOk: false, present: new Set() });
  });
});

describe('receipts that prove nothing', () => {
  it.each([
    ['edited', () => ({ ...receipt, actorId: 'someone_else' }), 'not signed by the trusted ledger'],
    ['signed by another key', () => resign({}), 'not signed by the trusted ledger'],
    ['another receipt', () => ({ ...receipt, receiptId: 'x' }), 'not signed by the trusted ledger'],
    ['another format', () => ({ ...receipt, extra: 1 }), 'not in the receipt/2 format'],
  ])('%s', async (_name, body, problem) => {
    served.body = body();
    const result = await check();
    expect(result.present.size).toBe(0);
    expect(result.problems.join()).toContain(problem);
  });

  it.each([
    [404, 'no such receipt'],
    [500, 'answered 500'],
  ])('ledger answering %i', async (status, problem) => {
    served.status = status;
    expect((await check()).problems.join()).toContain(problem);
  });

  it('a ledger that is down', async () => {
    const result = await check(entry(), env({ CAMELOT_RECEIPT_URL: 'http://127.0.0.1:1' }));
    expect(result.present.size).toBe(0);
    expect(result.problems.join()).toContain('did not answer');
  });

  it.each([
    [{ manifestHash: sha256Hex('other') }, 'different change'],
    [{ taskId: 'other' }, 'different change'],
    [{ actionType: 'tests/unit' }, 'different kind of evidence'],
    [{ authorityEpoch: 3 }, 'another epoch'],
    [{ receiptId: 'other' }, 'another receipt'],
  ])('properly signed, but %o', async (changes, problem) => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const signerPublicKey = publicKey
      .export({ format: 'der', type: 'spki' })
      .toString('hex')
      .slice(-64);
    served.body = resign({ ...changes, signerPublicKey }, privateKey);
    const result = await check(entry(), env({ CAMELOT_RECEIPT_PUBLIC_KEY: signerPublicKey }));
    expect(result.present.size).toBe(0);
    expect(result.problems.join()).toContain(problem);
  });
});

describe('file checks that prove nothing', () => {
  const later = new Date(NOW.getTime() + 16 * 60_000);
  it.each([
    ['none', undefined, NOW, 'no attestation'],
    ['edited', { ...attestation, epoch: 5 }, NOW, 'not signed by the trusted guardian'],
    ['a signed read', golden.readAttestation, NOW, 'does not cover writing this diff'],
    ['too old', attestation, later, 'too old'],
    ['nonsense', { ok: true }, NOW, 'not in the vfs-attestation/2 format'],
  ])('%s', async (_name, offered, now, problem) => {
    const target = entry();
    target.vfsAttestation = offered;
    const result = await check(target, env(), now);
    expect(result.vfsOk).toBe(false);
    expect(result.problems.join()).toContain(problem);
  });

  it('one for another diff or task', async () => {
    for (const change of [{ diffSha256: sha256Hex('other') }, { taskId: 'other' }]) {
      const target = { ...entry(), manifest: { ...entry().manifest, ...change } };
      expect((await check(target)).vfsOk).toBe(false);
    }
  });
});

describe('verdicts that approve nothing', () => {
  /** Signs like Gideon does, with a key these tests hold. */
  function signedVerdict(changes: object, checks: unknown[] = gideon.checks) {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const key = publicKey.export({ format: 'der', type: 'spki' }).toString('hex').slice(-64);
    const unsigned = {
      ...gideon.verdict,
      evidenceHash: sha256Hex(JSON.stringify(checks)),
      ...changes,
      signerPublicKey: key,
      signature: '',
    };
    const signature = sign(null, Buffer.from(JSON.stringify(unsigned)), privateKey);
    const verdict = { ...unsigned, signature: `ed25519:${signature.toString('hex')}` };
    return { key, offered: { verdict, checks } };
  }

  it('a real PASS on claims nobody proved', async () => {
    const target = entry();
    target.gideon = golden.bareClaims;
    const result = await check(target);
    expect(golden.bareClaims.verdict.verdict).toBe('PASS');
    expect(result.gideon).toBe('pending');
    expect(result.problems.join()).toContain('not shown the verified evidence');
  });

  it.each([
    ['none', undefined, 'no verdict was offered'],
    ['nonsense', { verdict: 'PASS' }, 'not in the gideon-verdict/1 format'],
    [
      'edited',
      { ...gideon, verdict: { ...gideon.verdict, reason: 'x' } },
      'not signed by the trusted',
    ],
    ['by another signer', signedVerdict({}).offered, 'not signed by the trusted'],
    ['other checks', { ...gideon, checks: gideon.checks.slice(0, 1) }, 'different list of checks'],
  ])('%s', async (_name, offered, problem) => {
    const target = entry();
    target.gideon = offered;
    const result = await check(target);
    expect(result.gideon).toBe('pending');
    expect(result.problems.join()).toContain(problem);
  });

  it.each([
    [{ manifestHash: sha256Hex('other') }, 'different change'],
    [{ resultHash: sha256Hex('other') }, 'different change'],
    [{ taskId: 'other' }, 'different change'],
    [{ workspaceId: 'other' }, 'different change'],
    [{ vfsAttestationId: null }, 'file check that was not verified'],
    [{ authorityEpoch: 3 }, 'another epoch'],
    [{ timestamp: '2020-01-01T00:00:00Z' }, 'too old'],
  ])('properly signed, but %o', async (changes, problem) => {
    const { key, offered } = signedVerdict(changes);
    const target = entry();
    target.gideon = offered;
    const result = await check(target, env({ CAMELOT_GIDEON_PUBLIC_KEY: key }));
    expect(result.gideon).toBe('pending');
    expect(result.problems.join()).toContain(problem);
  });

  it.each([{ passed: false }, { required: false }, { evidenceHash: null }, { name: 'other' }])(
    'a PASS whose key check has %o',
    async (changes) => {
      const { key, offered } = signedVerdict({}, [{ ...gideon.checks[0], ...changes }]);
      const target = entry();
      target.gideon = offered;
      expect((await check(target, env({ CAMELOT_GIDEON_PUBLIC_KEY: key }))).gideon).toBe('pending');
    },
  );

  it.each([
    ['FAIL', 'fail'],
    ['QUARANTINE', 'fail'],
    ['INCONCLUSIVE', 'pending'],
  ])('%s', async (verdict, expected) => {
    const { key, offered } = signedVerdict({ verdict });
    const target = entry();
    target.gideon = offered;
    const result = await check(target, env({ CAMELOT_GIDEON_PUBLIC_KEY: key }));
    expect(result.gideon).toBe(expected);
  });

  it('any, once a receipt behind it is gone', async () => {
    served.status = 404;
    expect((await check()).gideon).toBe('pending');
  });

  it('any, until the operator sets the key', async () => {
    const settings = env({ CAMELOT_GIDEON_PUBLIC_KEY: '' });
    expect((await check(entry(), settings)).gideon).toBe('unavailable');
    expect(evidenceGateFrom(settings)).toMatchObject({
      gideonConnected: false,
      offBecause: 'CAMELOT_GIDEON_PUBLIC_KEY is not set',
    });
  });
});

describe('missing or unusable settings', () => {
  it.each([
    { CAMELOT_RECEIPT_URL: undefined },
    { CAMELOT_RECEIPT_URL: 'file:///etc/passwd' },
    { CAMELOT_RECEIPT_PUBLIC_KEY: '' },
    { CAMELOT_VFS_PUBLIC_KEY: '0'.repeat(64) },
    { CAMELOT_GIDEON_PUBLIC_KEY: 'not a key' },
    { CAMELOT_AUTHORITY_EPOCH: '0' },
    { CAMELOT_EPOCH_CERTIFICATE_PATH: '/run/epoch.json' },
  ])('block everything: %o', async (changes) => {
    const result = await check(entry(), env(changes));
    expect(result).toMatchObject({ present: new Set(), vfsOk: false, gideon: 'unavailable' });
    expect(evidenceGateFrom(env(changes)).gideonConnected).toBe(false);
    expect(result.problems.join()).toContain('not set up');
  });
});
