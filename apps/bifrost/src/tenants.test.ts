// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { sealEnvelope } from './envelope';
import { TenantRegistry, namespaceTopic } from './tenants';

describe('Bifrost TenantRegistry & Multi-Tenant Isolation', () => {
  it('provisions isolated tenants with boolean key presence and never exposes raw secrets', () => {
    const reg = new TenantRegistry();
    const tenant = reg.provision({
      realm: 'headartworks',
      name: 'Head Artworks Luxury',
      tier: 'sovereign',
      ramCeilingMb: 512,
    });

    expect(tenant.realm).toBe('headartworks');
    expect(tenant.keyConfigured).toBe(true);
    expect('signingSecret' in tenant).toBe(false);
    expect(reg.getSigningSecret('headartworks')).toBeTruthy();
    expect(reg.getNonceCache('headartworks')).not.toBe(reg.getNonceCache('sovereign-root'));
  });

  it('enforces tenant RAM ceiling via deterministic LRU cartridge eviction', () => {
    const reg = new TenantRegistry();
    reg.provision({
      realm: 'acme-agency',
      name: 'Acme Agency',
      tier: 'shared',
      ramCeilingMb: 512,
    });

    // crt_01 (45) + crt_02 (65) + crt_05 (210) + crt_06 (315) = 635 MB > 512 MB
    const res = reg.setCartridges('acme-agency', ['crt_01', 'crt_02', 'crt_05', 'crt_06']);
    expect(res.tenant.currentRamMb).toBeLessThanOrEqual(512);
    expect(res.evicted).toContain('Midas Lead Capture');
    expect(res.tenant.activeCartridges).toContain('crt_06');
  });

  it('namespaces WS topics per realm and rejects invalid realms', () => {
    expect(namespaceTopic('headartworks', 'vfs://worldtree/store')).toBe(
      'tenant:headartworks:vfs://worldtree/store',
    );
    expect(namespaceTopic('headartworks', 'tenant:headartworks:ast://main')).toBe(
      'tenant:headartworks:ast://main',
    );
    expect(() => namespaceTopic('BAD REALM!', 'state')).toThrow('INVALID_REALM');
  });

  it('verifies signed envelopes per tenant, blocks replays and cross-realm mismatches, and enforces token quotas', () => {
    const reg = new TenantRegistry();
    reg.provision({ realm: 'lisa-keychains', name: "Lisa's Custom Keychains", tier: 'shared' });
    const secret = reg.getSigningSecret('lisa-keychains') ?? '';
    const env = sealEnvelope(
      { op: 'sync' },
      {
        type: 'TENANT_OP',
        src: 'board',
        dst: 'bifrost',
        realm: 'lisa-keychains',
        node: 'cybertronia',
        seq: 1,
        secret,
      },
    );

    const first = reg.verifyTenantEnvelope('lisa-keychains', env);
    expect(first.valid).toBe(true);

    // Replay blocked by tenant's isolated BoundedNonceCache
    const replay = reg.verifyTenantEnvelope('lisa-keychains', env);
    expect(replay.valid).toBe(false);
    expect(replay.reasons).toContain('nonce replay detected');

    // Cross-realm mismatch fails closed
    const crossRealm = reg.verifyTenantEnvelope('sovereign-root', env);
    expect(crossRealm.valid).toBe(false);
    expect(crossRealm.reasons).toContain('realm_mismatch: fail closed');

    // Daily token quota enforcement (shared default = 500_000)
    expect(reg.consumeTokenQuota('lisa-keychains', 400_000).allowed).toBe(true);
    const over = reg.consumeTokenQuota('lisa-keychains', 200_000);
    expect(over.allowed).toBe(false);
    expect(over.remaining).toBe(100_000);
  });

  it('hydrates persisted tenants from a persistence adapter', async () => {
    const now = new Date();
    const reg = new TenantRegistry();
    const loaded = await reg.hydrate({
      async loadAll() {
        return [
          {
            realm: 'invisioned-agency',
            name: 'Invisioned Marketing Agency',
            tier: 'sovereign',
            ramCeilingMb: 1024,
            activeCartridges: JSON.stringify(['crt_01', 'crt_03']),
            keyConfigured: true,
            createdAt: now,
            updatedAt: now,
          },
        ];
      },
      async upsert() {
        // no-op mock
      },
    });

    expect(loaded).toBe(1);
    const hydrated = reg.get('invisioned-agency');
    expect(hydrated?.name).toBe('Invisioned Marketing Agency');
    expect(hydrated?.activeCartridges).toEqual(['crt_01', 'crt_03']);
    expect(hydrated?.currentRamMb).toBe(165);
  });
});
