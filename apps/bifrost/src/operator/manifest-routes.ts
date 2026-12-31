// SPDX-License-Identifier: MIT

import { type Request, type Response, Router } from 'express';
import { z } from 'zod';
import type { EvidenceGate } from './evidence';
import type { ManifestRegistry } from './manifests';

const EvidenceBodySchema = z
  .object({
    receipts: z
      .array(z.object({ ref: z.string(), receiptId: z.string().uuid() }).strict())
      .max(16)
      .default([]),
    vfsAttestation: z.record(z.string(), z.unknown()).optional(),
    gideon: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export interface ManifestRouteDeps {
  manifests: ManifestRegistry;
  evidence: EvidenceGate;
  authorize: (req: Request) => boolean;
  now: () => Date;
}

/** Lets a worker register a change and offer evidence for it. Neither one
 * approves anything: evidence is checked again when the operator decides. */
export function createManifestRouter(deps: ManifestRouteDeps): Router {
  const router = Router();
  router.use('/effect-manifests', (req, res, next) => {
    if (deps.authorize(req)) return next();
    res.status(401).json({ error: 'UNAUTHORIZED' });
  });
  router.post('/effect-manifests', (req, res) => register(deps, req, res));
  router.post('/effect-manifests/:manifestId/evidence', (req, res) => offer(deps, req, res));
  return router;
}

function register(deps: ManifestRouteDeps, req: Request, res: Response): void {
  const result = deps.manifests.register(req.body, deps.now());
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  const { manifest, manifestHash } = result.entry;
  res.status(201).json({ status: 'REGISTERED', manifestId: manifest.manifestId, manifestHash });
}

async function offer(deps: ManifestRouteDeps, req: Request, res: Response): Promise<void> {
  const entry = deps.manifests.get(req.params.manifestId as string);
  if (!entry) {
    res.status(404).json({ error: 'MANIFEST_NOT_REGISTERED' });
    return;
  }
  const parsed = EvidenceBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'INVALID_EVIDENCE_BODY', issues: parsed.error.issues });
    return;
  }
  const { receipts, vfsAttestation, gideon } = parsed.data;
  const unknown = receipts.find(({ ref }) => !entry.manifest.requiredEvidence.includes(ref));
  if (unknown) {
    res.status(400).json({ error: 'EVIDENCE_NOT_REQUIRED', ref: unknown.ref });
    return;
  }
  for (const { ref, receiptId } of receipts) entry.receiptIds.set(ref, receiptId);
  if (vfsAttestation) entry.vfsAttestation = vfsAttestation;
  if (gideon) entry.gideon = gideon;
  const result = await deps.evidence.check(entry, deps.now());
  res.json({ ...result, present: [...result.present] });
}
