// SPDX-License-Identifier: MIT

/** Console commands that aren't connected to anything yet. Each reply says so,
 * because an operator could otherwise act on a check that never ran. */
const DEMO_REPLIES: Record<string, string> = {
  '//shield': 'Demo only: no sandbox or protection was turned on.',
  '//verify': 'Demo only: no tests or proofs were run.',
  '//gate': 'Demo only: no approval was requested.',
  '//sync': 'Demo only: no ledger or memory was updated.',
  '//seal': 'Demo only: nothing was signed or deployed.',
};

export function demoReply(command: string): string | undefined {
  return DEMO_REPLIES[command];
}
