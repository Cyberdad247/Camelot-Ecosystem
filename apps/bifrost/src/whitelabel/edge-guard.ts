// SPDX-License-Identifier: MIT
// Per-Tenant Edge Guard: Sliding-Window Rate Limiter & Realm API Key Verification
// for White-Label Enterprise Realms (Global Law 3 bounded bucket map).

import crypto from 'node:crypto';
import type { RequestHandler } from 'express';
import { type TenantRegistry, normalizeRealm } from '../tenants';

interface WindowBucket {
  count: number;
  resetAt: number;
}

export interface TenantRateLimitOptions {
  maxRequestsPerWindow?: number;
  windowMs?: number;
  maxBuckets?: number;
  now?: () => number;
}

/**
 * Bounded per-tenant sliding-window rate limiter (strictly capped to <= 2048 buckets).
 */
export function createTenantRateLimitGuard(options: TenantRateLimitOptions = {}): RequestHandler {
  const maxRequests = options.maxRequestsPerWindow ?? 120;
  const windowMs = options.windowMs ?? 60_000;
  const maxBuckets = options.maxBuckets ?? 2048;
  const now = options.now ?? Date.now;
  const buckets = new Map<string, WindowBucket>();

  return (req, res, next) => {
    const rawRealm =
      (typeof req.header('x-camelot-realm') === 'string' && req.header('x-camelot-realm')) ||
      (typeof req.params?.realm === 'string' && req.params.realm) ||
      'sovereign-root';
    const realm = normalizeRealm(rawRealm) ?? 'sovereign-root';
    const currentMs = now();

    const existing = buckets.get(realm);
    if (!existing || existing.resetAt <= currentMs) {
      if (buckets.size >= maxBuckets && !buckets.has(realm)) {
        const oldest = buckets.keys().next().value;
        if (oldest !== undefined) buckets.delete(oldest);
      }
      buckets.set(realm, { count: 1, resetAt: currentMs + windowMs });
      res.setHeader('X-RateLimit-Limit', String(maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxRequests - 1)));
      next();
      return;
    }

    if (existing.count >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - currentMs) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'TENANT_RATE_LIMIT_EXCEEDED',
        realm,
        retryAfterSec,
      });
      return;
    }

    existing.count += 1;
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxRequests - existing.count)));
    next();
  };
}

/**
 * Verify per-tenant Bearer/API key against TenantRegistry using constant-time comparison.
 */
export function createTenantRealmAuthGuard(registry: TenantRegistry): RequestHandler {
  return (req, res, next) => {
    const rawRealm = req.header('x-camelot-realm') ?? req.params?.realm ?? '';
    const realm = normalizeRealm(rawRealm);
    if (!realm) {
      res.status(400).json({ error: 'INVALID_REALM' });
      return;
    }
    const expectedSecret = registry.getSigningSecret(realm);
    if (!expectedSecret) {
      res.status(404).json({ error: 'REALM_NOT_FOUND', realm });
      return;
    }
    const authHeader = req.header('authorization') ?? '';
    const supplied =
      authHeader.replace(/^Bearer\s+/i, '').trim() || (req.header('x-tenant-key') ?? '').trim();
    if (!supplied || supplied.length !== expectedSecret.length) {
      res.status(401).json({ error: 'TENANT_UNAUTHORIZED', realm });
      return;
    }
    const valid = crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expectedSecret));
    if (!valid) {
      res.status(401).json({ error: 'TENANT_UNAUTHORIZED', realm });
      return;
    }
    next();
  };
}
