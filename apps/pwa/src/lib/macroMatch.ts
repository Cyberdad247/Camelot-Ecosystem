// SPDX-License-Identifier: MIT

import type { Macro } from '../types/macro';

export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,/#!$%^&*;:{}=\-_`~()?'"]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Finds the enabled macro whose whole trigger phrase was spoken. Extra words
 * around it are fine ("hey lakisha emergency lockdown"). Part of a phrase is
 * not: "lock" must never start "emergency lockdown".
 */
export function findMacro(macros: Macro[], transcript: string): Macro | null {
  const spoken = normalizeText(transcript);
  if (!spoken) return null;

  const enabled = macros.filter((m) => m.enabled && normalizeText(m.phrase));
  return (
    enabled.find((m) => normalizeText(m.phrase) === spoken) ??
    enabled.find((m) => ` ${spoken} `.includes(` ${normalizeText(m.phrase)} `)) ??
    null
  );
}

/** Asks first when the macro is marked `hitl_confirm`. No answer means no. */
export function isMacroApproved(macro: Macro, ask: (question: string) => boolean): boolean {
  if (macro.safetyTier !== 'hitl_confirm') return true;
  const steps = macro.steps.map((step, i) => `${i + 1}. ${step.label}`).join('\n');
  return ask(`Run "${macro.name}"?\n\n${steps}`) === true;
}
