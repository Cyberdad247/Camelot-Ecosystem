// SPDX-License-Identifier: MIT

/**
 * Whether a `receipt://` reference points to a real receipt. No receipt ledger
 * is connected, so none can be confirmed. Checking only the prefix would accept
 * any text a caller made up.
 */
export function requiredEvidencePresent(_ref: string): boolean {
  return false;
}

/**
 * Whether the VFS guardian attested the change under review. No guardian is
 * connected, so there is no attestation. Approvals stay blocked until real
 * adapters replace both of these functions.
 */
export function vfsEvidenceOk(): boolean {
  return false;
}
