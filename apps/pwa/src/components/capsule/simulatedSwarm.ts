// SPDX-License-Identifier: MIT

import type { KnightResult } from './BioKineticSwarmWorkbench';

const KNIGHTS = [
  ['Sir_Codex', 'Rust/WASM Kinetic Implementation', 28],
  ['Sir_Boris', 'Architecture & Thermodynamics Audit', 19],
  ['Lady_Mnemosyne', 'GraphMemory & CRDT Context Ingest', 22],
  ['Sir_Warden', 'Fuzzing & Fault Injection Test', 31],
] as const;

/** Shown when no swarm backend answers. No work was done, so nothing here may
 * claim a pass, a proof, an evidence hash or a seal. */
export function simulateSwarm(faultOnCodex: boolean): KnightResult[] {
  return KNIGHTS.map(([knight_id, role, execution_ms]) => {
    const retried = faultOnCodex && knight_id === 'Sir_Codex';
    return {
      knight_id,
      role,
      output_text: `SIMULATED [${knight_id}]: no work was run.`,
      evidence_hash: '',
      retry_count: retried ? 1 : 0,
      status: 'SIMULATED',
      execution_ms,
      loop_prompt_logs: retried ? ['Simulated a failed first attempt, then a retry.'] : [],
    };
  });
}

/** The status a run may show: verified only if every knight's work was. */
export function swarmStatus(results: KnightResult[]): KnightResult['status'] {
  if (results.length === 0) return 'FAILED';
  const pending = results.find((result) => result.status !== 'VERIFIED');
  return pending ? pending.status : 'VERIFIED';
}
