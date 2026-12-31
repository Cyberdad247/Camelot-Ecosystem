// SPDX-License-Identifier: MIT

import { z } from 'zod';
import { payloadHash } from './chain';
import { type EffectManifest, EffectManifestSchema } from './contracts';

const MAX_MANIFESTS = 1000;
const MAX_LIFETIME_MS = 24 * 60 * 60_000;

/** What a change must state before anyone can be asked to approve it. */
const RegistrableManifestSchema = EffectManifestSchema.extend({
  manifestId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  diffSha256: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  requiredEvidence: z.array(z.string().startsWith('receipt://')).min(1).max(16),
}).strict();

export interface RegisteredManifest {
  readonly manifest: EffectManifest;
  /** Receipts must carry this hash, so they can't be reused for another change. */
  readonly manifestHash: string;
  /** Required evidence reference → id of the ledger receipt offered for it. */
  readonly receiptIds: Map<string, string>;
  vfsAttestation?: unknown;
  /** Gideon's signed verdict and the checks it was given. */
  gideon?: unknown;
  /** Final. A denied change has to be registered again under a new id. */
  decision?: 'APPROVED' | 'DENIED';
  leaseId?: string;
}

export type Registration =
  | { ok: true; entry: RegisteredManifest }
  | { ok: false; status: 400 | 409 | 503; error: string };

/** Changes awaiting a decision. Held in memory: a restart forgets them, which
 * blocks approval until they are registered again. */
export class ManifestRegistry {
  private entries = new Map<string, RegisteredManifest>();

  get(manifestId: string): RegisteredManifest | undefined {
    return this.entries.get(manifestId);
  }

  /** The change most recently registered for a task. */
  latestFor(taskId: string): RegisteredManifest | undefined {
    return [...this.entries.values()].reverse().find((e) => e.manifest.taskId === taskId);
  }

  register(input: unknown, now: Date): Registration {
    const parsed = RegistrableManifestSchema.safeParse(input);
    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      const field = issue?.path.join('.') || 'manifest';
      return { ok: false, status: 400, error: `${field}: ${issue?.message}` };
    }
    const manifest = parsed.data;
    const remaining = Date.parse(manifest.expiresAt) - now.getTime();
    if (!(remaining > 0 && remaining <= MAX_LIFETIME_MS)) {
      return { ok: false, status: 400, error: 'expiresAt: must be within the next 24 hours' };
    }
    const manifestHash = payloadHash(manifest);
    const existing = this.entries.get(manifest.manifestId);
    if (existing) {
      // An approval covers exact content, so an id can't be given new content.
      return existing.manifestHash === manifestHash
        ? { ok: true, entry: existing }
        : { ok: false, status: 409, error: 'manifestId is taken by a different manifest' };
    }
    this.dropExpired(now);
    if (this.entries.size >= MAX_MANIFESTS) {
      return { ok: false, status: 503, error: 'too many manifests are awaiting a decision' };
    }
    const entry: RegisteredManifest = {
      manifest: Object.freeze(manifest),
      manifestHash,
      receiptIds: new Map(),
    };
    this.entries.set(manifest.manifestId, entry);
    return { ok: true, entry };
  }

  private dropExpired(now: Date): void {
    for (const [id, { manifest }] of this.entries) {
      if (Date.parse(manifest.expiresAt) <= now.getTime()) this.entries.delete(id);
    }
  }
}
