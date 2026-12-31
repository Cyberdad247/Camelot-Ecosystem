// SPDX-License-Identifier: MIT

import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { signedText, verifyEd25519 } from './signed';

const CertificateSchema = z
  .object({
    schemaVersion: z.literal('authority-epoch/1'),
    certificateId: z.string(),
    epoch: z.number().int().positive(),
    activeBrain: z.string(),
    previousBrain: z.string().nullable(),
    promotionMode: z.string(),
    promotedAt: z.string(),
    reason: z.string(),
    receiptHeadSequence: z.number().int().nonnegative(),
    stateDigest: z.string(),
    signerPublicKey: z.string(),
    signature: z.string(),
  })
  .strict();

const FIELD_ORDER = Object.keys(CertificateSchema.shape);

/** Reads the epoch fresh each time, because promotion replaces the file while
 * Bifrost is running. Throws unless the pinned key signed it. */
export async function readEpochCertificate(path: string, pinnedKey: string): Promise<number> {
  const certificate = CertificateSchema.parse(JSON.parse(await readFile(path, 'utf8')));
  const text = signedText(certificate, FIELD_ORDER, ['signature']);
  if (
    certificate.signerPublicKey !== pinnedKey ||
    !verifyEd25519(pinnedKey, text, certificate.signature)
  ) {
    throw new Error('epoch certificate was not signed by the pinned key');
  }
  return certificate.epoch;
}
