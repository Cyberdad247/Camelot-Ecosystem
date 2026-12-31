import { describe, expect, it } from 'vitest';
import { WEBGL_MIN_NODE_COUNT, shouldEnableWebGLDepth } from './optIn.js';

describe('optIn', () => {
  it('exposes the threshold constant', () => {
    expect(WEBGL_MIN_NODE_COUNT).toBe(50);
  });
  it('enables WebGL only above the threshold', () => {
    expect(shouldEnableWebGLDepth(50)).toBe(false);
    expect(shouldEnableWebGLDepth(51)).toBe(true);
    expect(shouldEnableWebGLDepth(200)).toBe(true);
    expect(shouldEnableWebGLDepth(500)).toBe(true);
  });
});
