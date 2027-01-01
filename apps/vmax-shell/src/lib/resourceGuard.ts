// SPDX-License-Identifier: MIT
// RAM and degraded-mode guard for the Cybertronia interface node (T51).
// Pure helpers only. OS metrics are passed in by the caller.

import {
  INTERFACE_OPTIONAL_TRIM_ORDER,
  INTERFACE_RAM_LIMITS,
  type InterfaceHealth,
  type InterfaceRamProfile,
} from './interfaceContract';

export interface RamClassification {
  profile: InterfaceRamProfile;
  usedMb: number | null;
  ceilingMb: 4096 | 8192;
  degradedAboveMb: number | null;
  health: InterfaceHealth;
  trimRecommended: string[];
}

export function classifyRamUsage(
  usedMb: number | null,
  profile: InterfaceRamProfile,
): RamClassification {
  const ceilingMb =
    profile === 'server'
      ? INTERFACE_RAM_LIMITS.serverCeilingMb
      : INTERFACE_RAM_LIMITS.nodeCeilingMb;
  const degradedAboveMb = profile === 'node' ? INTERFACE_RAM_LIMITS.nodeDegradedAboveMb : null;

  if (usedMb === null || !Number.isFinite(usedMb) || usedMb < 0) {
    return {
      profile,
      usedMb: null,
      ceilingMb,
      degradedAboveMb,
      health: 'UNKNOWN',
      trimRecommended: [],
    };
  }

  let health: InterfaceHealth = 'LIVE';
  if (usedMb > ceilingMb) {
    health = 'DARK';
  } else if (degradedAboveMb !== null && usedMb > degradedAboveMb) {
    health = 'DEGRADED';
  }

  const trimRecommended =
    profile === 'node' && health !== 'LIVE' ? [...INTERFACE_OPTIONAL_TRIM_ORDER] : [];

  return {
    profile,
    usedMb,
    ceilingMb,
    degradedAboveMb,
    health,
    trimRecommended,
  };
}
