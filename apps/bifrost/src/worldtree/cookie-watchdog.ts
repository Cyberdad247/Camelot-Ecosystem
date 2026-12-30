// SPDX-License-Identifier: MIT
// Tier 4 Google NotebookLM Cookie-Expiry Watchdog (Zero Secret Leakage).
// Inspects expiration metadata ONLY from storage_state.json and emits
// Excalibur / WS alerts when auth cookies approach expiry (<= 24h) or expire.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type CookieHealthStatus = 'HEALTHY' | 'EXPIRING_SOON' | 'EXPIRED' | 'MISSING';

export interface CookieWatchdogReport {
  checkedAt: string;
  status: CookieHealthStatus;
  storagePath: string;
  authCookiesFound: number;
  earliestExpiryAt?: string;
  hoursRemaining?: number;
  warningThresholdHours: number;
  alertRecommended: boolean;
}

const CRITICAL_GOOGLE_COOKIES = new Set([
  'SID',
  'HSID',
  'SSID',
  'APISID',
  'SAPISID',
  '__Secure-1PSID',
  '__Secure-3PSID',
  '__Secure-1PAPISID',
  '__Secure-3PAPISID',
]);

export function resolveDefaultStorageStatePath(): string {
  const home = os.homedir();
  const profileDefault = path.join(
    home,
    '.notebooklm',
    'profiles',
    'default',
    'storage_state.json',
  );
  if (fs.existsSync(profileDefault)) return profileDefault;
  return path.join(home, '.notebooklm', 'storage_state.json');
}

/**
 * Inspect Google NotebookLM session cookie expiration timestamps WITHOUT
 * ever returning or logging cookie values (Hard Constraint #1: Zero Secrets).
 */
export function checkNotebookLmCookieHealth(options?: {
  storagePath?: string;
  warningThresholdHours?: number;
  nowMs?: number;
}): CookieWatchdogReport {
  const nowMs = options?.nowMs ?? Date.now();
  const warningThresholdHours = options?.warningThresholdHours ?? 24;
  const storagePath = options?.storagePath ?? resolveDefaultStorageStatePath();
  const checkedAt = new Date(nowMs).toISOString();

  let rawJson: string | null = null;
  if (!options?.storagePath && process.env.NOTEBOOKLM_AUTH_JSON) {
    rawJson = process.env.NOTEBOOKLM_AUTH_JSON;
  } else if (fs.existsSync(storagePath)) {
    try {
      rawJson = fs.readFileSync(storagePath, 'utf8');
    } catch {
      rawJson = null;
    }
  }

  if (!rawJson) {
    return {
      checkedAt,
      status: 'MISSING',
      storagePath,
      authCookiesFound: 0,
      warningThresholdHours,
      alertRecommended: true,
    };
  }

  try {
    const parsed = JSON.parse(rawJson) as {
      cookies?: Array<{ name?: string; expires?: number }>;
    };
    const cookies = Array.isArray(parsed.cookies) ? parsed.cookies : [];
    const critical = cookies.filter(
      (c) =>
        typeof c.name === 'string' &&
        CRITICAL_GOOGLE_COOKIES.has(c.name) &&
        typeof c.expires === 'number' &&
        c.expires > 0,
    );

    if (critical.length === 0) {
      return {
        checkedAt,
        status: 'MISSING',
        storagePath,
        authCookiesFound: 0,
        warningThresholdHours,
        alertRecommended: true,
      };
    }

    const earliestEpochSec = Math.min(...critical.map((c) => c.expires as number));
    const earliestExpiryMs = earliestEpochSec * 1000;
    const hoursRemaining = Number(((earliestExpiryMs - nowMs) / 3_600_000).toFixed(2));

    let status: CookieHealthStatus;
    if (hoursRemaining <= 0) {
      status = 'EXPIRED';
    } else if (hoursRemaining <= warningThresholdHours) {
      status = 'EXPIRING_SOON';
    } else {
      status = 'HEALTHY';
    }

    return {
      checkedAt,
      status,
      storagePath,
      authCookiesFound: critical.length,
      earliestExpiryAt: new Date(earliestExpiryMs).toISOString(),
      hoursRemaining,
      warningThresholdHours,
      alertRecommended: status !== 'HEALTHY',
    };
  } catch {
    return {
      checkedAt,
      status: 'MISSING',
      storagePath,
      authCookiesFound: 0,
      warningThresholdHours,
      alertRecommended: true,
    };
  }
}
