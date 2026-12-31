// SPDX-License-Identifier: MIT

'use client';

import { shouldEnableWebGLDepth } from '@camelot/worldtree';
import dynamic from 'next/dynamic';
import { deriveNodePositions } from './depthPositions';

const GOLD = '#D4AF37';

// R3F's Canvas creates a WebGL context at mount time, so it must never render
// on the server: load it lazily with ssr disabled (pwa quirk: 'use client'
// above any file using next/dynamic({ ssr: false })).
const Canvas = dynamic(() => import('@react-three/fiber').then((m) => m.Canvas), {
  ssr: false,
});

export interface WebGLOptInViewProps {
  /** Graph nodes; only their count and order feed the deterministic layout. */
  readonly nodes: readonly unknown[];
  /** Host opt-in (e.g. resource governor); the >50-node predicate also applies. */
  readonly enable: boolean;
}

/**
 * Opt-in WebGL depth view: renders one gold node sphere per graph node on a
 * deterministic spiral. Renders nothing unless the host opts in AND the shared
 * >50-node predicate passes — graphs of 50 or fewer keep the 2D/CSS stage.
 */
export function WebGLOptInView({ nodes, enable }: WebGLOptInViewProps) {
  if (!enable || !shouldEnableWebGLDepth(nodes.length)) return null;

  const positions = deriveNodePositions(nodes);

  return (
    <Canvas camera={{ position: [0, 0, 40], fov: 50 }}>
      <ambientLight intensity={0.6} />
      <pointLight position={[20, 20, 30]} intensity={1.2} />
      {positions.map((position) => (
        <mesh key={`${position[0]},${position[1]}`} position={[position[0], position[1], 0]}>
          <sphereGeometry args={[0.4, 12, 12]} />
          <meshStandardMaterial color={GOLD} />
        </mesh>
      ))}
    </Canvas>
  );
}
