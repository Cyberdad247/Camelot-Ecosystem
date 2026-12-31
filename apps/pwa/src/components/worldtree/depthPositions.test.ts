// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { deriveNodePositions } from './depthPositions.js';

describe('deriveNodePositions', () => {
  it('returns one position per node, deterministically', () => {
    const a = deriveNodePositions([{}, {}, {}]);
    const b = deriveNodePositions([{}, {}, {}]);
    expect(a).toEqual(b);
    expect(a).toHaveLength(3);
    expect(new Set(a.map((p) => p.join(','))).size).toBe(3);
  });
});
