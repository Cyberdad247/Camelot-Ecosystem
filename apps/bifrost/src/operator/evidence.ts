// SPDX-License-Identifier: MIT

import { type HubTrust, hubTrustFrom } from './hub-trust';
import { checkReceipt } from './ledger-receipt';
import type { RegisteredManifest } from './manifests';
import { checkAttestation } from './vfs-attestation';

export interface EvidenceResult {
  /** Required evidence references that were proven. */
  present: ReadonlySet<string>;
  vfsOk: boolean;
  /** Why anything is missing, for the operator. */
  problems: string[];
}

export type EvidenceChecker = (entry: RegisteredManifest, now: Date) => Promise<EvidenceResult>;

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function unproven(problem: string): EvidenceResult {
  return { present: new Set(), vfsOk: false, problems: [problem] };
}

/** Checks evidence at the moment of decision. Anything that can't be proven,
 * including because a service is down, counts as missing. */
export function createEvidenceChecker(trust: HubTrust): EvidenceChecker {
  return async (entry, now) => {
    let epoch: number;
    try {
      epoch = await trust.currentEpoch();
    } catch {
      return unproven('the current authority epoch could not be verified');
    }
    const present = new Set<string>();
    const problems: string[] = [];
    await Promise.all(
      entry.manifest.requiredEvidence.map(async (ref) => {
        try {
          await checkReceipt(trust, entry, ref, epoch);
          present.add(ref);
        } catch (error) {
          problems.push(`${ref}: ${reason(error)}`);
        }
      }),
    );
    let vfsOk = false;
    try {
      checkAttestation(trust, entry, epoch, now);
      vfsOk = true;
    } catch (error) {
      problems.push(`file check: ${reason(error)}`);
    }
    return { present, vfsOk, problems };
  };
}

/** Until every trusted key is configured, nothing counts as evidence. */
export function evidenceCheckerFrom(env: Record<string, string | undefined>): EvidenceChecker {
  try {
    return createEvidenceChecker(hubTrustFrom(env));
  } catch (error) {
    const problem = `evidence checks are not set up: ${reason(error)}`;
    console.warn(`[Bifrost/operator] approvals are blocked, ${problem}`);
    return async () => unproven(problem);
  }
}
