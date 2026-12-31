// SPDX-License-Identifier: MIT

import type { DiffEvidence, TestRunResult } from './contracts';

export type GideonVerdict = 'pass' | 'fail' | 'pending' | 'unavailable';

export const GIDEON_UNAVAILABLE = {
  state: 'AUDIT_SUSPENDED',
  message: 'Gideon audit adapter unavailable; promotion and write approval blocked.',
  lastVerifiedTimestamp: null,
} as const;

/** Verdict for demo mode, from scripted test results. Real approvals use
 * Gideon's signed verdict instead (see gideon-verdict.ts). */
export function verdictFor(
  diff: DiffEvidence,
  testRuns: TestRunResult[],
  opts: { unavailable?: boolean } = {},
): GideonVerdict {
  if (opts.unavailable) return 'unavailable';
  if (testRuns.some((t) => t.status === 'failed')) return 'fail';
  if (testRuns.some((t) => t.status === 'passed') && testRuns.every((t) => t.status === 'passed')) {
    return 'pass';
  }
  return 'pending';
}
