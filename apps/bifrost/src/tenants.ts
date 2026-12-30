// SPDX-License-Identifier: MIT
import { randomBytes } from 'node:crypto';
import type express from 'express';
import { Router } from 'express';
import { z } from 'zod';
import {
  type BifrostEnvelope,
  BoundedNonceCache,
  type EnvelopeVerification,
  verifyEnvelope,
} from './envelope';
import { PrismaClient } from './generated/client';

export type TenantTier = 'shared' | 'sovereign';

export interface CartridgeSpec {
  id: string;
  name: string;
  ramCostMb: number;
  category: 'Conversion' | 'Sales' | 'Intel' | 'UX' | 'Ops' | 'Visual';
}

export const CARTRIDGE_CATALOG: readonly CartridgeSpec[] = [
  { id: 'crt_01', name: 'Midas Lead Capture', ramCostMb: 45, category: 'Conversion' },
  { id: 'crt_02', name: 'B2B ROI Calculator', ramCostMb: 65, category: 'Sales' },
  { id: 'crt_03', name: 'SEO Forensic Scout', ramCostMb: 120, category: 'Intel' },
  { id: 'crt_04', name: 'Client Portal Comm', ramCostMb: 85, category: 'UX' },
  { id: 'crt_05', name: 'Agentic Ads Swarm', ramCostMb: 210, category: 'Ops' },
  { id: 'crt_06', name: 'WebGPU Spatial Hub', ramCostMb: 315, category: 'Visual' },
] as const;

const CARTRIDGE_BY_ID = new Map<string, CartridgeSpec>(CARTRIDGE_CATALOG.map((c) => [c.id, c]));

export interface TenantRecord {
  realm: string;
  name: string;
  tier: TenantTier;
  ramCeilingMb: number;
  activeCartridges: string[];
  currentRamMb: number;
  dailyTokenLimit: number;
  tokensUsedToday: number;
  /** Boolean presence flag ONLY — raw secrets are never serialized (Hard Constraint #1). */
  keyConfigured: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TenantPersistenceAdapter {
  loadAll(): Promise<
    Array<{
      realm: string;
      name: string;
      tier: string;
      ramCeilingMb: number;
      activeCartridges: string;
      keyConfigured: boolean;
      createdAt: Date;
      updatedAt: Date;
    }>
  >;
  upsert(tenant: TenantRecord): Promise<void>;
}

export function createPrismaTenantAdapter(): TenantPersistenceAdapter {
  const prisma = new PrismaClient({ log: ['error'] });
  return {
    async loadAll() {
      return prisma.tenant.findMany();
    },
    async upsert(tenant: TenantRecord) {
      await prisma.tenant.upsert({
        where: { realm: tenant.realm },
        create: {
          realm: tenant.realm,
          name: tenant.name,
          tier: tenant.tier,
          ramCeilingMb: tenant.ramCeilingMb,
          activeCartridges: JSON.stringify(tenant.activeCartridges),
          keyConfigured: tenant.keyConfigured,
        },
        update: {
          name: tenant.name,
          tier: tenant.tier,
          ramCeilingMb: tenant.ramCeilingMb,
          activeCartridges: JSON.stringify(tenant.activeCartridges),
          keyConfigured: tenant.keyConfigured,
        },
      });
    },
  };
}

interface InternalTenant extends TenantRecord {
  signingSecret?: string;
  nonceCache: BoundedNonceCache;
}

const REALM_REGEX = /^[a-z0-9][a-z0-9_-]{1,47}$/;

export function normalizeRealm(raw: string): string | null {
  const clean = raw.trim().toLowerCase();
  return REALM_REGEX.test(clean) ? clean : null;
}

/** Prefix any WS topic with `tenant:<realm>:` for strict multi-tenant stream isolation. */
export function namespaceTopic(realm: string, topic: string): string {
  const cleanRealm = normalizeRealm(realm);
  if (!cleanRealm) {
    throw new Error(`INVALID_REALM: ${realm}`);
  }
  const cleanTopic = topic.trim();
  const prefix = `tenant:${cleanRealm}:`;
  return cleanTopic.startsWith(prefix) ? cleanTopic : `${prefix}${cleanTopic}`;
}

export class TenantRegistry {
  private readonly tenants = new Map<string, InternalTenant>();
  private persistence?: TenantPersistenceAdapter;

  constructor(persistence?: TenantPersistenceAdapter) {
    this.persistence = persistence;
    // Seed canonical sovereign root realm so single-tenant deployments work out of the box.
    this.provision({
      realm: 'sovereign-root',
      name: 'Camelot Sovereign Root',
      tier: 'sovereign',
      ramCeilingMb: 4096,
      activeCartridges: ['crt_01', 'crt_02'],
    });
  }

  private persistAsync(record: TenantRecord): void {
    if (!this.persistence) return;
    void this.persistence.upsert(record).catch((err) => {
      console.error(`[TenantRegistry] persist failed for realm=${record.realm}:`, err);
    });
  }

  async hydrate(adapter?: TenantPersistenceAdapter): Promise<number> {
    const target = adapter ?? this.persistence;
    if (!target) return 0;
    this.persistence = target;
    const rows = await target.loadAll();
    let loaded = 0;
    for (const row of rows) {
      const cleanRealm = normalizeRealm(row.realm);
      if (!cleanRealm) continue;
      let carts: string[] = [];
      try {
        const parsed = JSON.parse(row.activeCartridges || '[]');
        if (Array.isArray(parsed)) {
          carts = parsed.filter(
            (id): id is string => typeof id === 'string' && CARTRIDGE_BY_ID.has(id),
          );
        }
      } catch {
        carts = [];
      }
      const tier: TenantTier = row.tier === 'sovereign' ? 'sovereign' : 'shared';
      const existing = this.tenants.get(cleanRealm);
      const internal: InternalTenant = {
        realm: cleanRealm,
        name: row.name,
        tier,
        ramCeilingMb: row.ramCeilingMb,
        activeCartridges: carts,
        currentRamMb: this.computeRam(carts),
        dailyTokenLimit: tier === 'sovereign' ? 5_000_000 : 500_000,
        tokensUsedToday: existing?.tokensUsedToday ?? 0,
        keyConfigured: true,
        signingSecret: existing?.signingSecret ?? randomBytes(32).toString('hex'),
        nonceCache: existing?.nonceCache ?? new BoundedNonceCache(2048, 60_000),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
      this.tenants.set(cleanRealm, internal);
      loaded++;
    }
    return loaded;
  }

  private toPublic(t: InternalTenant): TenantRecord {
    return {
      realm: t.realm,
      name: t.name,
      tier: t.tier,
      ramCeilingMb: t.ramCeilingMb,
      activeCartridges: [...t.activeCartridges],
      currentRamMb: t.currentRamMb,
      dailyTokenLimit: t.dailyTokenLimit,
      tokensUsedToday: t.tokensUsedToday,
      keyConfigured: Boolean(t.signingSecret),
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    };
  }

  private computeRam(cartridgeIds: string[]): number {
    return cartridgeIds.reduce((sum, id) => sum + (CARTRIDGE_BY_ID.get(id)?.ramCostMb ?? 0), 0);
  }

  list(): TenantRecord[] {
    return Array.from(this.tenants.values()).map((t) => this.toPublic(t));
  }

  get(realm: string): TenantRecord | undefined {
    const clean = normalizeRealm(realm);
    if (!clean) return undefined;
    const found = this.tenants.get(clean);
    return found ? this.toPublic(found) : undefined;
  }

  getNonceCache(realm: string): BoundedNonceCache | undefined {
    const clean = normalizeRealm(realm);
    if (!clean) return undefined;
    return this.tenants.get(clean)?.nonceCache;
  }

  getSigningSecret(realm: string): string | undefined {
    const clean = normalizeRealm(realm);
    if (!clean) return undefined;
    return this.tenants.get(clean)?.signingSecret;
  }

  provision(input: {
    realm: string;
    name: string;
    tier?: TenantTier;
    ramCeilingMb?: number;
    activeCartridges?: string[];
  }): TenantRecord {
    const cleanRealm = normalizeRealm(input.realm);
    if (!cleanRealm) {
      throw new Error('INVALID_REALM: must match ^[a-z0-9][a-z0-9_-]{1,47}$');
    }
    if (this.tenants.has(cleanRealm)) {
      throw new Error(`TENANT_EXISTS: realm '${cleanRealm}' already provisioned`);
    }
    const tier: TenantTier = input.tier ?? 'shared';
    const maxAllowed = tier === 'sovereign' ? 8192 : 4096;
    const ramCeilingMb = Math.max(128, Math.min(input.ramCeilingMb ?? 512, maxAllowed));
    const now = new Date().toISOString();
    const validCarts = (input.activeCartridges ?? []).filter((id) => CARTRIDGE_BY_ID.has(id));

    const internal: InternalTenant = {
      realm: cleanRealm,
      name: input.name.trim(),
      tier,
      ramCeilingMb,
      activeCartridges: [],
      currentRamMb: 0,
      dailyTokenLimit: tier === 'sovereign' ? 5_000_000 : 500_000,
      tokensUsedToday: 0,
      keyConfigured: true,
      signingSecret: randomBytes(32).toString('hex'),
      nonceCache: new BoundedNonceCache(2048, 60_000),
      createdAt: now,
      updatedAt: now,
    };
    this.tenants.set(cleanRealm, internal);

    if (validCarts.length > 0) {
      this.setCartridges(cleanRealm, validCarts);
    } else {
      this.persistAsync(this.toPublic(internal));
    }
    return this.toPublic(internal);
  }

  /**
   * Assign cartridges for a tenant while strictly enforcing its RAM ceiling via
   * deterministic LRU eviction (oldest cartridges evicted first).
   */
  setCartridges(
    realm: string,
    requestedIds: string[],
  ): { tenant: TenantRecord; evicted: string[] } {
    const cleanRealm = normalizeRealm(realm);
    const internal = cleanRealm ? this.tenants.get(cleanRealm) : undefined;
    if (!internal) {
      throw new Error(`TENANT_NOT_FOUND: ${realm}`);
    }

    const deduped: string[] = [];
    for (const id of requestedIds) {
      if (CARTRIDGE_BY_ID.has(id) && !deduped.includes(id)) {
        deduped.push(id);
      }
    }

    const evicted: string[] = [];
    let currentRam = this.computeRam(deduped);
    while (currentRam > internal.ramCeilingMb && deduped.length > 1) {
      const oldest = deduped.shift();
      if (oldest) {
        const spec = CARTRIDGE_BY_ID.get(oldest);
        evicted.push(spec?.name ?? oldest);
      }
      currentRam = this.computeRam(deduped);
    }

    internal.activeCartridges = deduped;
    internal.currentRamMb = currentRam;
    internal.updatedAt = new Date().toISOString();
    const pub = this.toPublic(internal);
    this.persistAsync(pub);
    return { tenant: pub, evicted };
  }

  /** Verify a signed BifrostEnvelope against the tenant's isolated key and BoundedNonceCache. */
  verifyTenantEnvelope(realm: string, env: BifrostEnvelope, now?: number): EnvelopeVerification {
    const cleanRealm = normalizeRealm(realm);
    const internal = cleanRealm ? this.tenants.get(cleanRealm) : undefined;
    if (!internal || !internal.signingSecret) {
      return { valid: false, reasons: ['tenant_not_found_or_unconfigured'], trust_band: 'block' };
    }
    if (env.header.realm !== internal.realm) {
      return { valid: false, reasons: ['realm_mismatch: fail closed'], trust_band: 'block' };
    }
    return verifyEnvelope(env, {
      secret: internal.signingSecret,
      nonceCache: internal.nonceCache,
      now,
    });
  }

  /** Enforce per-tenant daily token quota (Global Law 3 / SaaS noisy-neighbor guard). */
  consumeTokenQuota(realm: string, tokens: number): { allowed: boolean; remaining: number } {
    const cleanRealm = normalizeRealm(realm);
    const internal = cleanRealm ? this.tenants.get(cleanRealm) : undefined;
    if (!internal) {
      return { allowed: false, remaining: 0 };
    }
    const delta = Math.max(0, Math.floor(tokens));
    if (internal.tokensUsedToday + delta > internal.dailyTokenLimit) {
      return {
        allowed: false,
        remaining: Math.max(0, internal.dailyTokenLimit - internal.tokensUsedToday),
      };
    }
    internal.tokensUsedToday += delta;
    return {
      allowed: true,
      remaining: Math.max(0, internal.dailyTokenLimit - internal.tokensUsedToday),
    };
  }

  rotateKey(realm: string): { realm: string; keyConfigured: boolean; rotatedAt: string } {
    const cleanRealm = normalizeRealm(realm);
    const internal = cleanRealm ? this.tenants.get(cleanRealm) : undefined;
    if (!internal) {
      throw new Error(`TENANT_NOT_FOUND: ${realm}`);
    }
    internal.signingSecret = randomBytes(32).toString('hex');
    internal.keyConfigured = true;
    internal.updatedAt = new Date().toISOString();
    this.persistAsync(this.toPublic(internal));
    return { realm: internal.realm, keyConfigured: true, rotatedAt: internal.updatedAt };
  }
}

const ProvisionSchema = z.object({
  realm: z.string().min(2).max(48),
  name: z.string().min(1).max(120),
  tier: z.enum(['shared', 'sovereign']).optional(),
  ramCeilingMb: z.number().int().min(128).max(8192).optional(),
  activeCartridges: z.array(z.string()).max(32).optional(),
});

const CartridgesSchema = z.object({
  cartridges: z.array(z.string()).max(32),
});

export function createTenantRouter(
  registry: TenantRegistry,
  requireOperator: express.RequestHandler,
): Router {
  const router = Router();
  router.use(requireOperator);

  router.get('/', (_req, res) => {
    res.status(200).json({
      count: registry.list().length,
      catalog: CARTRIDGE_CATALOG,
      tenants: registry.list(),
    });
  });

  router.post('/', (req, res) => {
    const parsed = ProvisionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'INVALID_TENANT_BODY', issues: parsed.error.issues });
      return;
    }
    try {
      const created = registry.provision(parsed.data);
      res.status(201).json(created);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'provision failed';
      const status = msg.startsWith('TENANT_EXISTS') ? 409 : 400;
      res.status(status).json({ error: msg });
    }
  });

  router.get('/:realm', (req, res) => {
    const tenant = registry.get(String(req.params.realm ?? ''));
    if (!tenant) {
      res.status(404).json({ error: 'TENANT_NOT_FOUND' });
      return;
    }
    res.status(200).json(tenant);
  });

  router.put('/:realm/cartridges', (req, res) => {
    const parsed = CartridgesSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'INVALID_CARTRIDGE_BODY', issues: parsed.error.issues });
      return;
    }
    try {
      const result = registry.setCartridges(String(req.params.realm ?? ''), parsed.data.cartridges);
      res.status(200).json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'update failed';
      res.status(msg.startsWith('TENANT_NOT_FOUND') ? 404 : 400).json({ error: msg });
    }
  });

  router.post('/:realm/rotate-key', (req, res) => {
    try {
      const result = registry.rotateKey(String(req.params.realm ?? ''));
      res.status(200).json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'rotate failed';
      res.status(msg.startsWith('TENANT_NOT_FOUND') ? 404 : 400).json({ error: msg });
    }
  });

  return router;
}
