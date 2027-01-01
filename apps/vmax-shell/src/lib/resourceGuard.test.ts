// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { classifyRamUsage } from './resourceGuard';

describe('interface RAM guard', () => {
  it('classifies node RAM at the boundaries', () => {
    expect(classifyRamUsage(3499, 'node').health).toBe('LIVE');
    expect(classifyRamUsage(3500, 'node').health).toBe('LIVE');
    expect(classifyRamUsage(3501, 'node').health).toBe('DEGRADED');
    expect(classifyRamUsage(4096, 'node').health).toBe('DEGRADED');
    expect(classifyRamUsage(4097, 'node').health).toBe('DARK');
  });

  it('classifies server RAM at the boundaries', () => {
    expect(classifyRamUsage(8192, 'server').health).toBe('LIVE');
    expect(classifyRamUsage(8193, 'server').health).toBe('DARK');
  });

  it('recommends trimming optional lanes only when a node is degraded or dark', () => {
    expect(classifyRamUsage(3500, 'node').trimRecommended).toEqual([]);
    expect(classifyRamUsage(3501, 'node').trimRecommended).toEqual([
      'omnivoice',
      'opencodex',
      'cognitive_service',
    ]);
    expect(classifyRamUsage(8193, 'server').trimRecommended).toEqual([]);
  });

  it('returns UNKNOWN when usage data is absent or invalid', () => {
    expect(classifyRamUsage(null, 'node').health).toBe('UNKNOWN');
    expect(classifyRamUsage(Number.NaN, 'server').health).toBe('UNKNOWN');
    expect(classifyRamUsage(-1, 'node').health).toBe('UNKNOWN');
  });
});
