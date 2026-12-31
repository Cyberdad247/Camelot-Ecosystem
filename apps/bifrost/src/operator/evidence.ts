// SPDX-License-Identifier: MIT

import type { GideonVerdict } from './gideon';
import { checkVerdict } from './gideon-verdict';
import { type HubTrust, hubTrustFrom } from './hub-trust';
import { type LedgerReceipt, checkReceipt } from './ledger-receipt';
import type { RegisteredManifest } from './manifests';
import { checkAttestation } from './vfs-attestation';

export interface EvidenceResult {
  /** Required evidence references that were proven. */
  present: ReadonlySet<string>;
  vfsOk: boolean;
  gideon: GideonVerdict;
  /** Why anything is missing, for the operator. */
  problems: string[];
}

export interface EvidenceGate {
  /** False until Gideon's key is configured. Nothing can be approved before. */
  gideonConnected: boolean;
  /** Why approvals are off, when they are. */
  offBecause?: string;
  check: (entry: RegisteredManifest, now: Date) => Promise<EvidenceResult>;
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function unproven(problem: string): EvidenceResult {
  return { present: new Set(), vfsOk: false, gideon: 'unavailable', problems: [problem] };
}

async function verifiedReceipts(
  trust: HubTrust,
  entry: RegisteredManifest,
  epoch: number,
  problems: string[],
): Promise<Map<string, LedgerReceipt>> {
  const receipts = new Map<string, LedgerReceipt>();
  await Promise.all(
    entry.manifest.requiredEvidence.map(async (ref) => {
      try {
        receipts.set(ref, await checkReceipt(trust, entry, ref, epoch));
      } catch (error) {
        problems.push(`${ref}: ${reason(error)}`);
      }
    }),
  );
  return receipts;
}

/** Checks evidence at the moment of decision. Anything that can't be proven,
 * including because a service is down, counts as missing. */
async function checkAll(
  trust: HubTrust,
  entry: RegisteredManifest,
  now: Date,
): Promise<EvidenceResult> {
  let epoch: number;
  try {
    epoch = await trust.currentEpoch();
  } catch {
    return unproven('the current authority epoch could not be verified');
  }
  const problems: string[] = [];
  const receipts = await verifiedReceipts(trust, entry, epoch, problems);
  let attestationId: string | undefined;
  try {
    attestationId = checkAttestation(trust, entry, epoch, now);
  } catch (error) {
    problems.push(`file check: ${reason(error)}`);
  }
  let gideon: GideonVerdict = trust.gideonKey ? 'pending' : 'unavailable';
  try {
    if (!trust.gideonKey) throw new Error('CAMELOT_GIDEON_PUBLIC_KEY is not set');
    gideon = checkVerdict(trust.gideonKey, { entry, receipts, attestationId, epoch, now });
    if (gideon !== 'pass') problems.push(`Gideon: the signed verdict is ${gideon}`);
  } catch (error) {
    problems.push(`Gideon: ${reason(error)}`);
  }
  return {
    present: new Set(receipts.keys()),
    vfsOk: attestationId !== undefined,
    gideon,
    problems,
  };
}

/** Until every trusted key is configured, nothing counts as evidence. */
export function evidenceGateFrom(env: Record<string, string | undefined>): EvidenceGate {
  try {
    const trust = hubTrustFrom(env);
    const gideonConnected = trust.gideonKey !== undefined;
    return {
      gideonConnected,
      offBecause: gideonConnected ? undefined : 'CAMELOT_GIDEON_PUBLIC_KEY is not set',
      check: (entry, now) => checkAll(trust, entry, now),
    };
  } catch (error) {
    const problem = `evidence checks are not set up: ${reason(error)}`;
    return { gideonConnected: false, offBecause: problem, check: async () => unproven(problem) };
  }
}
