// SPDX-License-Identifier: MIT

/**
 * Deterministic 2D layout for the opt-in WebGL depth view.
 *
 * Positions come from a golden-angle spiral seeded purely by node index: the
 * same node list always maps to the same coordinates (no randomness, no clock,
 * no side effects), so re-renders and reloads never reshuffle the stage.
 */
export function deriveNodePositions(nodes: readonly unknown[]): readonly [number, number][] {
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const positions: [number, number][] = [];
  for (let i = 0; i < nodes.length; i++) {
    const radius = 4 * Math.sqrt(i);
    const angle = i * goldenAngle;
    positions.push([radius * Math.cos(angle), radius * Math.sin(angle)]);
  }
  return positions;
}
