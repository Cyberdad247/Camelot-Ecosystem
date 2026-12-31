export const WEBGL_MIN_NODE_COUNT = 50;

export function shouldEnableWebGLDepth(nodeCount: number): boolean {
  return nodeCount > WEBGL_MIN_NODE_COUNT;
}
