// SPDX-License-Identifier: MIT

import { z } from 'zod';
import { sha256Hex } from './chain';
import type { LedgerReceipt } from './ledger-receipt';
import type { RegisteredManifest } from './manifests';
import { isRecent, signedText, verifyEd25519 } from './signed';

const VerdictSchema = z
  .object({
    schemaVersion: z.literal('gideon-verdict/1'),
    verdictId: z.string(),
    timestamp: z.string(),
    tenantId: z.string(),
    workspaceId: z.string(),
    missionId: z.string(),
    taskId: z.string(),
    manifestHash: z.string(),
    resultHash: z.string(),
    vfsAttestationId: z.string().nullable(),
    authorityEpoch: z.number().int().positive(),
    verdict: z.enum(['PASS', 'FAIL', 'INCONCLUSIVE', 'QUARANTINE']),
    reason: z.string(),
    evidenceHash: z.string(),
    verificationMode: z.string(),
    formalProof: z.boolean(),
    signerPublicKey: z.string(),
    signature: z.string().startsWith('ed25519:'),
  })
  .strict();

/** The checks Gideon was given. It signs only their hash, so they travel with
 * the verdict. */
const CheckSchema = z
  .object({
    name: z.string(),
    passed: z.boolean(),
    required: z.boolean().default(true),
    evidenceHash: z.string().nullable().default(null),
  })
  .strict();

const OfferSchema = z
  .object({ verdict: VerdictSchema, checks: z.array(CheckSchema).max(64) })
  .strict();

type Verdict = z.infer<typeof VerdictSchema>;
type Check = z.infer<typeof CheckSchema>;
const FIELD_ORDER = Object.keys(VerdictSchema.shape);
const CHECK_ORDER = Object.keys(CheckSchema.shape);

export interface JudgedEvidence {
  entry: RegisteredManifest;
  /** Receipts Bifrost has already verified, by evidence reference. */
  receipts: ReadonlyMap<string, LedgerReceipt>;
  /** Id of the file check Bifrost has already verified. */
  attestationId: string | undefined;
  epoch: number;
  now: Date;
}

function requireTrusted(verdict: Verdict, checks: Check[], pinnedKey: string): void {
  const text = signedText(verdict, FIELD_ORDER, ['signature']);
  const signature = verdict.signature.slice('ed25519:'.length);
  if (verdict.signerPublicKey !== pinnedKey || !verifyEd25519(pinnedKey, text, signature)) {
    throw new Error('the verdict was not signed by the trusted Gideon');
  }
  const judged = `[${checks.map((check) => signedText(check, CHECK_ORDER, [])).join(',')}]`;
  if (verdict.evidenceHash !== sha256Hex(judged)) {
    throw new Error('the verdict is for a different list of checks');
  }
}

function requireSameChange(verdict: Verdict, evidence: JudgedEvidence): void {
  const { manifest, manifestHash } = evidence.entry;
  if (
    verdict.manifestHash !== manifestHash ||
    verdict.resultHash !== manifest.diffSha256 ||
    verdict.taskId !== manifest.taskId ||
    verdict.workspaceId !== manifest.taskId
  ) {
    throw new Error('the verdict is for a different change');
  }
  if (!evidence.attestationId || verdict.vfsAttestationId !== evidence.attestationId) {
    throw new Error('the verdict relied on a file check that was not verified here');
  }
  if (verdict.authorityEpoch !== evidence.epoch) {
    throw new Error('the verdict is from another epoch');
  }
  if (!isRecent(verdict.timestamp, evidence.now)) throw new Error('the verdict is too old');
}

/**
 * Gideon believes whatever checks it is sent, so its PASS alone would let a
 * caller approve their own claims. Each required piece of evidence must be one
 * of those checks, and match the receipt Bifrost verified for it.
 */
function requireRealEvidence(checks: Check[], evidence: JudgedEvidence): void {
  for (const ref of evidence.entry.manifest.requiredEvidence) {
    const receipt = evidence.receipts.get(ref);
    const judged = checks.some(
      ({ name, passed, required, evidenceHash }) =>
        name === ref && passed && required && evidenceHash === receipt?.resultHash,
    );
    if (!receipt || !judged) {
      throw new Error(`it was not shown the verified evidence for ${ref}`);
    }
  }
}

/** Gideon's word on this change. Throws when the verdict can't be believed. */
export function checkVerdict(
  pinnedKey: string,
  evidence: JudgedEvidence,
): 'pass' | 'fail' | 'pending' {
  if (!evidence.entry.gideon) throw new Error('no verdict was offered');
  const parsed = OfferSchema.safeParse(evidence.entry.gideon);
  if (!parsed.success) throw new Error('the verdict is not in the gideon-verdict/1 format');
  const { verdict, checks } = parsed.data;
  requireTrusted(verdict, checks, pinnedKey);
  requireSameChange(verdict, evidence);
  if (verdict.verdict === 'INCONCLUSIVE') return 'pending';
  if (verdict.verdict !== 'PASS') return 'fail';
  requireRealEvidence(checks, evidence);
  return 'pass';
}
