// SPDX-License-Identifier: MIT

import express, { type RequestHandler } from 'express';
import type { WorldTreeCloudBrainCascade } from './cascade';
import { auditCloudBrainManifest } from './consolidator';
import type { WorldTreeQueryRequest, WorldTreeWriteRequest } from './contracts';
import { checkNotebookLmCookieHealth } from './cookie-watchdog';
import type { MemoryCiCdRunRequest, OpenNotebookMemoryCiCd } from './memory-cicd';
import type { WorldTreeLivingOptimizer } from './optimizer';

export interface WorldTreeRouterOptions {
  requireOperator?: RequestHandler;
  optimizer?: WorldTreeLivingOptimizer;
  memoryCiCd?: OpenNotebookMemoryCiCd;
  onEvent?: (eventType: string, payload: Record<string, unknown>) => void;
}

export function createWorldTreeRouter(
  cascade: WorldTreeCloudBrainCascade,
  options: WorldTreeRouterOptions = {},
): express.Router {
  const router = express.Router();
  const guard: RequestHandler = options.requireOperator ?? ((_req, _res, next) => next());

  // Lightweight unauthenticated health contract (no secrets exposed)
  router.get('/health', (_req, res) => {
    const status = cascade.getStatus();
    res.status(200).json({
      status: 'ok',
      worldTreeRootUuid: status.worldTreeRootUuid,
      tiers: {
        tier1_flash: status.tiers.tier1_flash.status,
        tier2_vector: status.tiers.tier2_vector.status,
        tier3_vfs: status.tiers.tier3_vfs.status,
        tier4_cloudbrain: status.tiers.tier4_cloudbrain.status,
      },
      manifestNotebooks: status.manifest.totalNotebooks,
      tokenReductionPct: status.metrics.tokenReductionPct,
    });
  });

  // Full 4-tier telemetry & cache metrics
  router.get('/status', guard, (_req, res) => {
    res.status(200).json(cascade.getStatus());
  });

  // Tier 4 NotebookLM Cookie-Expiry Watchdog (metadata only, zero secrets)
  router.get('/auth/health', guard, (_req, res) => {
    const report = checkNotebookLmCookieHealth();
    if (report.alertRecommended) {
      options.onEvent?.('WORLDTREE_COOKIE_EXPIRY_ALERT', {
        status: report.status,
        hoursRemaining: report.hoursRemaining,
        earliestExpiryAt: report.earliestExpiryAt,
      });
    }
    const statusCode =
      report.status === 'HEALTHY' ? 200 : report.status === 'EXPIRING_SOON' ? 200 : 503;
    res.status(statusCode).json(report);
  });

  // World Tree NotebookLM manifest summary + optional routing/filtering
  router.get('/manifest', guard, (req, res) => {
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const knightId = typeof req.query.knight === 'string' ? req.query.knight : undefined;
    const query = typeof req.query.q === 'string' ? req.query.q : undefined;
    const limitRaw =
      typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 25;
    const limit = Number.isFinite(limitRaw) ? limitRaw : 25;

    const summary = cascade.getManifestSummary();
    const notebooks = cascade.listManifestNotebooks({ category, knightId, query, limit });
    const routed =
      query || knightId ? cascade.routeNotebook(query ?? '', knightId, category) : undefined;

    res.status(200).json({
      summary,
      routed,
      count: notebooks.length,
      notebooks,
    });
  });

  // Position-addressed Tier 3 Open-Notebook VFS lookup for a Knight
  router.get('/vfs/knight/:knightId', guard, (req, res) => {
    try {
      const entries = cascade.readKnightTissue(req.params.knightId);
      res.status(200).json({
        knightId: req.params.knightId.toUpperCase(),
        vfsPath: `vfs://worldtree/knights/${req.params.knightId.toLowerCase()}/tether.json`,
        count: entries.length,
        entries,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'invalid knightId';
      res.status(400).json({ error: 'INVALID_KNIGHT_ID', message });
    }
  });

  // Full 4-Tier Cascade Query
  router.post('/query', guard, async (req, res) => {
    const body = (req.body ?? {}) as Partial<WorldTreeQueryRequest>;
    if (!body.query || typeof body.query !== 'string' || !body.query.trim()) {
      res.status(400).json({ error: 'INVALID_REQUEST', message: 'query is required' });
      return;
    }

    try {
      const result = await cascade.query({
        query: body.query,
        knightId: typeof body.knightId === 'string' ? body.knightId : undefined,
        category: typeof body.category === 'string' ? body.category : undefined,
        tenantId: typeof body.tenantId === 'string' ? body.tenantId : undefined,
        dataClassification: body.dataClassification,
        maxTier: body.maxTier,
        bypassCache: Boolean(body.bypassCache),
        forceTier4: Boolean(body.forceTier4),
        queryMode: body.queryMode,
        topK: typeof body.topK === 'number' ? body.topK : undefined,
      });

      options.onEvent?.('WORLDTREE_QUERY', {
        queryId: result.queryId,
        resolvedTier: result.resolvedTier,
        cacheHit: result.cacheHit,
        airGapped: result.airGapped,
        hitsCount: result.hits.length,
        latencyMs: result.latencyMs,
      });

      res.status(200).json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'worldtree query failed';
      const status = message.startsWith('INVALID_KNIGHT_ID') ? 400 : 500;
      res.status(status).json({ error: message });
    }
  });

  // Atomic Tier 3 Open-Notebook VFS ingest + L1 invalidation + optional Tier 4 promotion
  router.post('/ingest', guard, async (req, res) => {
    const body = (req.body ?? {}) as Partial<WorldTreeWriteRequest>;
    if (
      !body.knightId ||
      typeof body.knightId !== 'string' ||
      !body.title ||
      typeof body.title !== 'string' ||
      !body.content ||
      typeof body.content !== 'string'
    ) {
      res.status(400).json({
        error: 'INVALID_REQUEST',
        message: 'knightId, title, and content are required',
      });
      return;
    }

    try {
      const receipt = await cascade.ingest({
        knightId: body.knightId,
        title: body.title,
        content: body.content,
        artifactType: body.artifactType,
        tags: Array.isArray(body.tags) ? body.tags.filter((t) => typeof t === 'string') : undefined,
        promoteToCloudBrain: Boolean(body.promoteToCloudBrain),
      });

      options.onEvent?.('WORLDTREE_INGEST', {
        knightId: receipt.knightId,
        vfsPath: receipt.vfsPath,
        tiersUpdated: receipt.tiersUpdated,
        timestamp: receipt.timestamp,
      });

      // Hybrid Event Trigger: check Clean at 50 Sources autonomously after ingest
      let cleanReceipt: unknown;
      if (options.optimizer) {
        const tissueLen = cascade.readKnightTissue(receipt.knightId).length;
        if (tissueLen >= options.optimizer.cleanThreshold) {
          cleanReceipt = await options.optimizer.optimizeKnightTissue(receipt.knightId);
        }
      }

      res.status(201).json(cleanReceipt ? { ...receipt, autonomousClean: cleanReceipt } : receipt);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'worldtree ingest failed';
      const status = message.startsWith('INVALID_KNIGHT_ID') ? 400 : 500;
      res.status(status).json({ error: message });
    }
  });

  // Cache invalidation & manifest hot-reload
  router.post('/cache/invalidate', guard, (req, res) => {
    const reloadManifest = Boolean(
      (req.body as { reloadManifest?: boolean } | undefined)?.reloadManifest,
    );
    const result = cascade.invalidateCache(reloadManifest);
    res.status(200).json(result);
  });

  // ── Living Camelot-OS Autonomous Notebook Optimizer & Consolidator Routes ──
  if (options.optimizer) {
    const opt = options.optimizer;

    router.get('/optimizer/status', guard, (_req, res) => {
      res.status(200).json(opt.getStatus());
    });

    router.post('/optimizer/sweep', guard, async (req, res) => {
      const knightId =
        typeof (req.body as { knightId?: unknown } | undefined)?.knightId === 'string'
          ? (req.body as { knightId: string }).knightId
          : undefined;
      const result = await opt.runCloudBrainSweep(knightId);
      res.status(200).json(result);
    });

    router.get('/optimizer/consolidate', guard, (_req, res) => {
      const manifest = cascade.loadManifest(true);
      if (!manifest) {
        res.status(503).json({ error: 'MANIFEST_UNAVAILABLE' });
        return;
      }
      const audit = auditCloudBrainManifest(manifest, {
        cleanThreshold: opt.cleanThreshold,
        mitosisWarningThreshold: opt.mitosisWarningThreshold,
      });
      res.status(200).json(audit);
    });

    router.get('/optimizer/proposals', guard, (req, res) => {
      const status =
        typeof req.query.status === 'string'
          ? (req.query.status as
              | 'PENDING_HITL'
              | 'APPROVED'
              | 'REJECTED'
              | 'EXECUTED'
              | 'EXECUTION_FAILED')
          : undefined;
      const proposals = opt.listProposals(status);
      res.status(200).json({ count: proposals.length, proposals });
    });

    router.post('/optimizer/proposals/:id/approve', guard, async (req, res) => {
      const decisionNote =
        typeof (req.body as { decisionNote?: unknown } | undefined)?.decisionNote === 'string'
          ? (req.body as { decisionNote: string }).decisionNote
          : undefined;
      try {
        const proposal = await opt.approveProposal(req.params.id, decisionNote);
        res.status(200).json(proposal);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'approval failed';
        const status = message.startsWith('PROPOSAL_NOT_FOUND') ? 404 : 409;
        res.status(status).json({ error: message });
      }
    });

    router.post('/optimizer/proposals/:id/reject', guard, (req, res) => {
      const decisionNote =
        typeof (req.body as { decisionNote?: unknown } | undefined)?.decisionNote === 'string'
          ? (req.body as { decisionNote: string }).decisionNote
          : undefined;
      try {
        const proposal = opt.rejectProposal(req.params.id, decisionNote);
        res.status(200).json(proposal);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'rejection failed';
        res.status(404).json({ error: message });
      }
    });

    router.post('/optimizer/reconcile', guard, (req, res) => {
      const refreshLastSeen =
        (req.body as { refreshLastSeen?: boolean } | undefined)?.refreshLastSeen !== false;
      try {
        const result = opt.reconcileManifest(refreshLastSeen);
        res.status(200).json(result);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'reconcile failed';
        res.status(503).json({ error: message });
      }
    });

    router.post('/optimizer/verify', guard, async (req, res) => {
      const notebookUuids = Array.isArray(
        (req.body as { notebookUuids?: unknown } | undefined)?.notebookUuids,
      )
        ? (req.body as { notebookUuids: unknown[] }).notebookUuids.filter(
            (u): u is string => typeof u === 'string',
          )
        : undefined;
      const receipt = await opt.verifyOptimization(notebookUuids);
      res.status(200).json(receipt);
    });

    router.post('/rollup', guard, async (req, res) => {
      const sourceKnights = Array.isArray(
        (req.body as { sourceKnights?: unknown } | undefined)?.sourceKnights,
      )
        ? (req.body as { sourceKnights: unknown[] }).sourceKnights.filter(
            (k): k is string => typeof k === 'string',
          )
        : undefined;
      const receipt = await opt.rollupRootTissue(sourceKnights);
      res.status(201).json(receipt);
    });
  }

  // ── Continuous Open-Notebook Memory CI/CD Pipeline Routes ──
  if (options.memoryCiCd) {
    const cicd = options.memoryCiCd;

    router.get('/cicd/status', guard, (_req, res) => {
      res.status(200).json(cicd.getStatus());
    });

    router.get('/cicd/runs', guard, (req, res) => {
      const limitRaw =
        typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 20;
      const runs = cicd.listRuns(Number.isFinite(limitRaw) ? limitRaw : 20);
      res.status(200).json({ count: runs.length, runs });
    });

    router.get('/cicd/vfs-index', guard, (_req, res) => {
      const index = cicd.readRapidVfsIndex() ?? cicd.rebuildRapidVfsIndex();
      res.status(200).json(index);
    });

    router.post('/cicd/run', guard, async (req, res) => {
      const body = (req.body ?? {}) as MemoryCiCdRunRequest;
      try {
        const receipt = await cicd.runPipeline({
          trigger: body.trigger ?? 'manual',
          knightId: typeof body.knightId === 'string' ? body.knightId : undefined,
          sources: Array.isArray(body.sources) ? body.sources : undefined,
          autoReconcileManifest: Boolean(body.autoReconcileManifest),
          promoteToCloudBrain: Boolean(body.promoteToCloudBrain),
        });
        res.status(200).json(receipt);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'memory cicd pipeline failed';
        const status = message.startsWith('MEMORY_CICD_BUSY') ? 409 : 500;
        res.status(status).json({ error: message });
      }
    });
  }

  return router;
}
