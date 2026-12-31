// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import { shouldRenderDepthView } from './WebGLOptInView.js';

describe('shouldRenderDepthView', () => {
  it('renders only when the host opts in AND the graph is above the threshold', () => {
    expect(shouldRenderDepthView(false, 51)).toBe(false);
    expect(shouldRenderDepthView(true, 50)).toBe(false);
    expect(shouldRenderDepthView(true, 51)).toBe(true);
  });
});
