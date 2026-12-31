// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ENCLAVE_MACROS } from './defaultMacros';
import { findMacro, isMacroApproved } from './macroMatch';

const phraseFor = (spoken: string) => findMacro(DEFAULT_ENCLAVE_MACROS, spoken)?.phrase ?? null;

describe('findMacro', () => {
  it('matches the whole phrase, with or without words around it', () => {
    expect(phraseFor('Emergency lockdown!')).toBe('emergency lockdown');
    expect(phraseFor('hey Lakisha, emergency lockdown please')).toBe('emergency lockdown');
  });

  it.each(['lock', 'lockdown', 'emergency', 'treasury', 'deposit', 'open', ''])(
    'does not run a macro for the fragment "%s"',
    (spoken) => expect(phraseFor(spoken)).toBeNull(),
  );

  it('does not match inside a longer word', () => {
    expect(phraseFor('reopen vaults')).toBeNull();
  });

  it('skips disabled macros', () => {
    const off = DEFAULT_ENCLAVE_MACROS.map((m) => ({ ...m, enabled: false }));
    expect(findMacro(off, 'emergency lockdown')).toBeNull();
  });
});

describe('isMacroApproved', () => {
  const byPhrase = (phrase: string) => {
    const macro = DEFAULT_ENCLAVE_MACROS.find((m) => m.phrase === phrase);
    if (!macro) throw new Error(`no macro for ${phrase}`);
    return macro;
  };

  it('asks before a macro marked hitl_confirm and respects a no', () => {
    const ask = vi.fn(() => false);
    expect(isMacroApproved(byPhrase('deposit treasury reserve'), ask)).toBe(false);
    expect(ask).toHaveBeenCalledOnce();
    expect(isMacroApproved(byPhrase('deposit treasury reserve'), () => true)).toBe(true);
  });

  it('does not ask for an automatic macro', () => {
    const ask = vi.fn(() => false);
    expect(isMacroApproved(byPhrase('refresh dashboard'), ask)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });
});
