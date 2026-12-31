// SPDX-License-Identifier: MIT

import { createPublicKey, verify } from 'node:crypto';

/** DER header that turns 32 raw bytes into an Ed25519 public key. */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const MIN_DISTINCT_KEY_BYTES = 8;
const MAX_AGE_MS = 15 * 60_000;
const CLOCK_SKEW_MS = 60_000;

/** Whether a signed statement is fresh enough to act on. */
export function isRecent(timestamp: string, now: Date): boolean {
  const age = now.getTime() - Date.parse(timestamp);
  return age >= -CLOCK_SKEW_MS && age <= MAX_AGE_MS;
}

/** Rejects malformed keys and obvious placeholders such as all zeros. */
export function isUsablePublicKey(hex: string): boolean {
  if (!/^[0-9a-f]{64}$/.test(hex)) return false;
  return new Set(Buffer.from(hex, 'hex')).size >= MIN_DISTINCT_KEY_BYTES;
}

export function verifyEd25519(publicKeyHex: string, message: string, signatureHex: string) {
  if (!/^[0-9a-fA-F]{128}$/.test(signatureHex)) return false;
  try {
    const key = createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKeyHex, 'hex')]),
      format: 'der',
      type: 'spki',
    });
    return verify(null, Buffer.from(message, 'utf8'), key, Buffer.from(signatureHex, 'hex'));
  } catch {
    return false;
  }
}

/**
 * The exact text the Rust services sign: their fields in declaration order,
 * with the signature fields blanked. Fields missing from `value` are left out,
 * as serde does for skipped options.
 */
export function signedText(
  value: Record<string, unknown>,
  order: readonly string[],
  blanked: readonly string[],
): string {
  const ordered: Record<string, unknown> = {};
  for (const field of order) {
    if (value[field] === undefined) continue;
    ordered[field] = blanked.includes(field) ? '' : value[field];
  }
  return JSON.stringify(ordered);
}
