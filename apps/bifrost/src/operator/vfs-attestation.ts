// SPDX-License-Identifier: MIT

import { z } from 'zod';
import { sha256Hex } from './chain';
import type { HubTrust } from './hub-trust';
import type { RegisteredManifest } from './manifests';
import { signedText, verifyEd25519 } from './signed';

const MAX_AGE_MS = 15 * 60_000;
const CLOCK_SKEW_MS = 60_000;

const AttestationSchema = z
  .object({
    schema_version: z.literal('vfs-attestation/2'),
    attestation_id: z.string(),
    workspace_id: z.string(),
    lease_id: z.string(),
    epoch: z.number().int().positive(),
    resource_uri: z.string(),
    operation_hash: z.string(),
    content_hash: z.string().optional(),
    timestamp: z.string(),
    signer_public_key: z.string(),
    vfs_signature: z.string(),
  })
  .strict();

type VfsAttestation = z.infer<typeof AttestationSchema>;
const FIELD_ORDER = Object.keys(AttestationSchema.shape);

/** The guardian signs only a hash of the operation, so rebuild the write we
 * expect and compare. A signed read must not pass as a signed write. */
function isWriteOf(attestation: VfsAttestation, contentHash: string): boolean {
  const root = `vfs://${attestation.workspace_id}/`;
  if (!attestation.resource_uri.startsWith(root)) return false;
  const path = attestation.resource_uri.slice(root.length);
  const operation = JSON.stringify({ op_type: 'WRITE', path, expected_hash: contentHash });
  return attestation.operation_hash === sha256Hex(operation);
}

/** Throws unless the VFS guardian recently allowed this task to write exactly
 * the diff named in the manifest. */
export function checkAttestation(
  trust: HubTrust,
  { manifest, vfsAttestation }: RegisteredManifest,
  epoch: number,
  now: Date,
): void {
  if (!vfsAttestation) throw new Error('no attestation was offered');
  const parsed = AttestationSchema.safeParse(vfsAttestation);
  if (!parsed.success) throw new Error('the attestation is not in the vfs-attestation/2 format');
  const attestation = parsed.data;
  const text = signedText(attestation, FIELD_ORDER, ['vfs_signature']);
  if (
    attestation.signer_public_key !== trust.vfsKey ||
    !verifyEd25519(trust.vfsKey, text, attestation.vfs_signature)
  ) {
    throw new Error('the attestation was not signed by the trusted guardian');
  }
  if (attestation.workspace_id !== manifest.taskId) {
    throw new Error('the attestation is for a different task');
  }
  if (
    attestation.content_hash !== manifest.diffSha256 ||
    !isWriteOf(attestation, manifest.diffSha256)
  ) {
    throw new Error('the attestation does not cover writing this diff');
  }
  if (attestation.epoch !== epoch) throw new Error('the attestation is from another epoch');
  const age = now.getTime() - Date.parse(attestation.timestamp);
  if (!(age >= -CLOCK_SKEW_MS && age <= MAX_AGE_MS)) throw new Error('the attestation is too old');
}
