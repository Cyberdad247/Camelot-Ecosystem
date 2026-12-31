// SPDX-License-Identifier: MIT

import { z } from 'zod';
import { sha256Hex } from './chain';
import type { HubTrust } from './hub-trust';
import type { RegisteredManifest } from './manifests';
import { signedText, verifyEd25519 } from './signed';

const TIMEOUT_MS = 3000;
const MAX_RECEIPT_CHARS = 64 * 1024;

const ReceiptSchema = z
  .object({
    schemaVersion: z.literal('receipt/2'),
    receiptId: z.string(),
    sequence: z.number().int().nonnegative(),
    timestamp: z.string(),
    tenantId: z.string(),
    workspaceId: z.string(),
    missionId: z.string(),
    taskId: z.string(),
    actorId: z.string(),
    actionType: z.string(),
    resourceUri: z.string(),
    manifestHash: z.string(),
    capabilityLeaseId: z.string().nullable(),
    approvalId: z.string().nullable(),
    vfsAttestationId: z.string().nullable(),
    gideonVerdictId: z.string().nullable(),
    arthurResolutionId: z.string().nullable(),
    resultHash: z.string(),
    authorityEpoch: z.number().int().positive(),
    parentReceiptHash: z.string().nullable(),
    receiptHash: z.string(),
    signerPublicKey: z.string(),
    signature: z.string().startsWith('ed25519:'),
  })
  .strict();

export type LedgerReceipt = z.infer<typeof ReceiptSchema>;
const FIELD_ORDER = Object.keys(ReceiptSchema.shape);

async function fetchReceipt(trust: HubTrust, receiptId: string): Promise<LedgerReceipt> {
  const response = await fetch(`${trust.receiptUrl}/receipts/${encodeURIComponent(receiptId)}`, {
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => {
    throw new Error('the receipt ledger did not answer');
  });
  if (response.status === 404) throw new Error('the ledger has no such receipt');
  if (!response.ok) throw new Error(`the receipt ledger answered ${response.status}`);
  const text = await response.text();
  if (text.length > MAX_RECEIPT_CHARS) throw new Error('the receipt is too large');
  const parsed = ReceiptSchema.safeParse(JSON.parse(text));
  if (!parsed.success) throw new Error('the receipt is not in the receipt/2 format');
  return parsed.data;
}

function isSignedByLedger(receipt: LedgerReceipt, pinnedKey: string): boolean {
  const text = signedText(receipt, FIELD_ORDER, ['receiptHash', 'signature']);
  return (
    receipt.signerPublicKey === pinnedKey &&
    receipt.receiptHash === sha256Hex(text) &&
    verifyEd25519(pinnedKey, receipt.receiptHash, receipt.signature.slice('ed25519:'.length))
  );
}

/** Throws unless the ledger holds a signed receipt of this kind of evidence,
 * for exactly this manifest, from the current authority epoch. */
export async function checkReceipt(
  trust: HubTrust,
  entry: RegisteredManifest,
  ref: string,
  epoch: number,
): Promise<LedgerReceipt> {
  const receiptId = entry.receiptIds.get(ref);
  if (!receiptId) throw new Error('no receipt was offered');
  const receipt = await fetchReceipt(trust, receiptId);
  if (!isSignedByLedger(receipt, trust.receiptKey)) {
    throw new Error('the receipt was not signed by the trusted ledger');
  }
  if (receipt.receiptId !== receiptId) throw new Error('the ledger returned another receipt');
  if (receipt.manifestHash !== entry.manifestHash || receipt.taskId !== entry.manifest.taskId) {
    throw new Error('the receipt is for a different change');
  }
  if (`receipt://${receipt.actionType}` !== ref) {
    throw new Error('the receipt records a different kind of evidence');
  }
  if (receipt.authorityEpoch !== epoch) throw new Error('the receipt is from another epoch');
  return receipt;
}
