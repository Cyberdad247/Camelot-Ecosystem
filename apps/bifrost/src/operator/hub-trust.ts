// SPDX-License-Identifier: MIT

import { readEpochCertificate } from './epoch';
import { isUsablePublicKey } from './signed';

/** Whose signatures count as evidence. All of it comes from Bifrost's own
 * settings: a key named inside a receipt proves only that someone signed it. */
export interface HubTrust {
  receiptUrl: string;
  receiptKey: string;
  vfsKey: string;
  /** Approvals stay off while this is missing. */
  gideonKey: string | undefined;
  currentEpoch: () => Promise<number>;
}

type Env = Record<string, string | undefined>;

function required(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function publicKey(env: Env, name: string): string {
  const key = required(env, name).toLowerCase();
  if (!isUsablePublicKey(key)) throw new Error(`${name} is not a usable Ed25519 public key`);
  return key;
}

function epochSource(env: Env): () => Promise<number> {
  if (env.CAMELOT_EPOCH_CERTIFICATE_PATH?.trim() || env.CAMELOT_EPOCH_PUBLIC_KEY?.trim()) {
    const path = required(env, 'CAMELOT_EPOCH_CERTIFICATE_PATH');
    const key = publicKey(env, 'CAMELOT_EPOCH_PUBLIC_KEY');
    return () => readEpochCertificate(path, key);
  }
  const epoch = Number(required(env, 'CAMELOT_AUTHORITY_EPOCH'));
  if (!Number.isSafeInteger(epoch) || epoch < 1) {
    throw new Error('CAMELOT_AUTHORITY_EPOCH must be a whole number, 1 or higher');
  }
  return async () => epoch;
}

/** Throws with the first missing or unusable setting. */
export function hubTrustFrom(env: Env): HubTrust {
  const url = new URL(required(env, 'CAMELOT_RECEIPT_URL'));
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('CAMELOT_RECEIPT_URL must be an http or https address');
  }
  return {
    receiptUrl: url.href.replace(/\/+$/, ''),
    receiptKey: publicKey(env, 'CAMELOT_RECEIPT_PUBLIC_KEY'),
    vfsKey: publicKey(env, 'CAMELOT_VFS_PUBLIC_KEY'),
    gideonKey: env.CAMELOT_GIDEON_PUBLIC_KEY?.trim()
      ? publicKey(env, 'CAMELOT_GIDEON_PUBLIC_KEY')
      : undefined,
    currentEpoch: epochSource(env),
  };
}
