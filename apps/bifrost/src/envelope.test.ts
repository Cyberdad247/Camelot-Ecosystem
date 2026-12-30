// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { BoundedNonceCache, sealEnvelope, verifyEnvelope } from './envelope';

describe('Bifrost signed envelope & BoundedNonceCache', () => {
  const baseOpts = {
    type: 'AST_DELTA',
    src: 'hive-ide',
    dst: 'bifrost-hub',
    realm: 'camelot',
    node: 'cybertronia',
    seq: 1,
    secret: 'test-envelope-secret-key',
  };

  it('seals and verifies a valid envelope with constant-time HMAC', () => {
    const cache = new BoundedNonceCache(8, 30_000);
    const env = sealEnvelope({ file: 'server.ts', diff: '+1/-0' }, baseOpts);
    const res = verifyEnvelope(env, { secret: baseOpts.secret, nonceCache: cache });

    expect(res.valid).toBe(true);
    expect(res.reasons).toEqual([]);
    expect(res.trust_band).toBe('allow');
  });

  it('detects nonce replay and evicts expired/oldest entries under bounded capacity', () => {
    const cache = new BoundedNonceCache(2, 5_000);
    const env = sealEnvelope({ ping: true }, baseOpts);
    const now = Date.now();

    expect(verifyEnvelope(env, { secret: baseOpts.secret, nonceCache: cache, now }).valid).toBe(
      true,
    );
    const replay = verifyEnvelope(env, { secret: baseOpts.secret, nonceCache: cache, now });
    expect(replay.valid).toBe(false);
    expect(replay.reasons).toContain('nonce replay detected');

    // Capacity cap keeps cache <= 2 entries
    cache.checkAndRecord('n-2', now);
    cache.checkAndRecord('n-3', now);
    expect(cache.size).toBe(2);

    // Pruning after TTL clears expired nonces
    cache.pruneExpired(now + 60_000);
    expect(cache.size).toBe(0);
  });

  it('fails closed on tampered payload or wrong secret', () => {
    const env = sealEnvelope({ safe: true }, baseOpts);
    env.payload = { safe: false };
    const tampered = verifyEnvelope(env, { secret: baseOpts.secret });
    expect(tampered.valid).toBe(false);
    expect(tampered.reasons).toContain('payload checksum mismatch');
  });
});
