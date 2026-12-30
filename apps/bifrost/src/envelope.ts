// SPDX-License-Identifier: MIT
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

/**
 * Bifrost signed message envelope — Camelot-OS trust plane.
 * Promoted from handover/payload/bifrost/bifrost-envelope.ts with bounded TTL
 * nonce eviction (Global Law 3: 4 GB Node ceiling) and constant-time HMAC verification.
 */

export type TrustBand = 'allow' | 'warn' | 'review' | 'block' | 'quarantine';
export type QueuePriority = 'critical' | 'high' | 'normal' | 'low';

export interface BifrostHeader {
  ver: string;
  msg_id: string;
  trace_id: string;
  parent_id?: string;
  type: string;
  src: string;
  dst: string;
  realm: string;
  session?: string;
  node: string;
  cartridge?: string;
  operator?: string;
  ts: string;
  nonce: string;
  expires: string;
  seq: number;
  priority: QueuePriority;
  trust_band: TrustBand;
  policy_decision?: string;
  sig_alg: 'hmac-sha256';
  sig?: string;
  checksum_alg: 'sha256';
  checksum?: string;
  provenance_ref?: string;
}

export interface BifrostEnvelope<T = unknown> {
  header: BifrostHeader;
  payload: T;
}

export interface EnvelopeVerification {
  valid: boolean;
  reasons: string[];
  trust_band: TrustBand;
}

const BIFROST_VER = '1.0';
const DEFAULT_NONCE_TTL_MS = 60_000;
const DEFAULT_MAX_NONCES = 4096;

/**
 * Bounded TTL replay-protection cache. Evicts expired entries and caps memory
 * at `maxEntries` (FIFO eviction) so replay protection stays O(1) RAM.
 */
export class BoundedNonceCache {
  private readonly entries = new Map<string, number>();

  constructor(
    private readonly maxEntries = DEFAULT_MAX_NONCES,
    private readonly defaultTtlMs = DEFAULT_NONCE_TTL_MS,
  ) {}

  get size(): number {
    return this.entries.size;
  }

  /** Returns true if nonce was already seen and unexpired; otherwise records it. */
  checkAndRecord(nonce: string, now = Date.now(), ttlMs = this.defaultTtlMs): boolean {
    this.pruneExpired(now);
    const existingExpiry = this.entries.get(nonce);
    if (existingExpiry !== undefined && existingExpiry > now) {
      return true;
    }
    if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(nonce, now + ttlMs);
    return false;
  }

  pruneExpired(now = Date.now()): void {
    for (const [key, expiresAt] of this.entries) {
      if (expiresAt <= now) {
        this.entries.delete(key);
      }
    }
  }
}

function canonicalPayload(payload: unknown): string {
  return JSON.stringify(payload ?? null);
}

function headerSigningString(h: BifrostHeader): string {
  return [
    h.ver,
    h.msg_id,
    h.trace_id,
    h.parent_id ?? '',
    h.type,
    h.src,
    h.dst,
    h.realm,
    h.session ?? '',
    h.node,
    h.cartridge ?? '',
    h.operator ?? '',
    h.ts,
    h.nonce,
    h.expires,
    String(h.seq),
    h.priority,
    h.trust_band,
    h.policy_decision ?? '',
    h.sig_alg,
    h.checksum_alg,
    h.checksum ?? '',
    h.provenance_ref ?? '',
  ].join('|');
}

export interface SealOptions {
  type: string;
  src: string;
  dst: string;
  realm: string;
  node: string;
  seq: number;
  secret: string;
  ttlMs?: number;
  session?: string;
  cartridge?: string;
  operator?: string;
  parentId?: string;
  traceId?: string;
  priority?: QueuePriority;
  trustBand?: TrustBand;
  policyDecision?: string;
  provenanceRef?: string;
}

export function sealEnvelope<T>(payload: T, opts: SealOptions): BifrostEnvelope<T> {
  const now = Date.now();
  const header: BifrostHeader = {
    ver: BIFROST_VER,
    msg_id: randomUUID(),
    trace_id: opts.traceId ?? randomUUID(),
    parent_id: opts.parentId,
    type: opts.type,
    src: opts.src,
    dst: opts.dst,
    realm: opts.realm,
    session: opts.session,
    node: opts.node,
    cartridge: opts.cartridge,
    operator: opts.operator,
    ts: new Date(now).toISOString(),
    nonce: randomUUID(),
    expires: new Date(now + (opts.ttlMs ?? 30_000)).toISOString(),
    seq: opts.seq,
    priority: opts.priority ?? 'normal',
    trust_band: opts.trustBand ?? 'allow',
    policy_decision: opts.policyDecision,
    sig_alg: 'hmac-sha256',
    checksum_alg: 'sha256',
    provenance_ref: opts.provenanceRef,
  };

  header.checksum = createHash('sha256').update(canonicalPayload(payload)).digest('hex');
  header.sig = createHmac('sha256', opts.secret).update(headerSigningString(header)).digest('hex');

  return { header, payload };
}

export interface VerifyOptions {
  secret: string;
  expectedVer?: string;
  nonceCache?: BoundedNonceCache;
  now?: number;
}

export function verifyEnvelope(env: BifrostEnvelope, opts: VerifyOptions): EnvelopeVerification {
  const reasons: string[] = [];
  const h = env.header;
  const now = opts.now ?? Date.now();

  if ((opts.expectedVer ?? BIFROST_VER) !== h.ver) {
    return { valid: false, reasons: ['version_mismatch: fail closed'], trust_band: 'block' };
  }

  const expiresMs = new Date(h.expires).getTime();
  if (!Number.isFinite(expiresMs) || now > expiresMs) {
    reasons.push('envelope expired');
  }

  if (opts.nonceCache) {
    const ttlMs = Number.isFinite(expiresMs)
      ? Math.max(1_000, expiresMs - now)
      : DEFAULT_NONCE_TTL_MS;
    if (opts.nonceCache.checkAndRecord(h.nonce, now, ttlMs)) {
      reasons.push('nonce replay detected');
    }
  }

  const checksum = createHash('sha256').update(canonicalPayload(env.payload)).digest('hex');
  if (!h.checksum || checksum !== h.checksum) {
    reasons.push('payload checksum mismatch');
  }

  const expectedSig = createHmac('sha256', opts.secret)
    .update(headerSigningString(h))
    .digest('hex');
  const sigBuf = Buffer.from(h.sig ?? '');
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    reasons.push('signature mismatch');
  }

  return {
    valid: reasons.length === 0,
    reasons,
    trust_band: reasons.length === 0 ? h.trust_band : 'block',
  };
}
