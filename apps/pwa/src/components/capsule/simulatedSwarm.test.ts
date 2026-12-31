// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { demoReply } from './runicDemoReplies';
import { simulateSwarm, swarmStatus } from './simulatedSwarm';

const FALSE_CLAIMS = /VERIFIED|PASSED|\[SAT\]|sealed|finalized|engaged|locked|synchronized/i;

describe('simulated swarm', () => {
  it.each([true, false])('never claims work was done or checked (fault: %s)', (fault) => {
    const results = simulateSwarm(fault);
    expect(results).toHaveLength(4);
    for (const result of results) {
      expect(result.status).toBe('SIMULATED');
      expect(result.evidence_hash).toBe('');
      expect(JSON.stringify(result)).not.toMatch(FALSE_CLAIMS);
    }
    expect(swarmStatus(results)).toBe('SIMULATED');
  });

  it('is verified only when every result is', () => {
    const [first, ...rest] = simulateSwarm(false).map((r) => ({
      ...r,
      status: 'VERIFIED' as const,
    }));
    expect(swarmStatus([first, ...rest])).toBe('VERIFIED');
    expect(swarmStatus([{ ...first, status: 'FAILED' }, ...rest])).toBe('FAILED');
    expect(swarmStatus([])).toBe('FAILED');
  });
});

describe('console commands with nothing behind them', () => {
  it.each(['//shield', '//verify', '//gate', '//sync', '//seal'])('%s says so', (command) => {
    const reply = demoReply(command);
    expect(reply).toMatch(/^Demo only/);
    expect(reply).not.toMatch(FALSE_CLAIMS);
  });

  it('leaves other commands alone', () => {
    expect(demoReply('//lattice')).toBeUndefined();
  });
});
