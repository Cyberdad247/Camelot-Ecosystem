// SPDX-License-Identifier: MIT

import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_CLEAN_SOURCE_THRESHOLD,
  WORLDTREE_ROOT_UUID,
  WorldTreeCloudBrainCascade,
  WorldTreeLivingOptimizer,
  auditCloudBrainManifest,
  createWorldTreeRouter,
  findLikewiseMergeCandidates,
} from './index';

function createOptimizerFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'camelot-wt-opt-'));
  const manifestPath = path.join(dir, 'NOTEBOOK_MANIFEST.json');
  const openNotebookDir = path.join(dir, 'open_notebook');
  fs.mkdirSync(openNotebookDir, { recursive: true });

  const manifest = {
    version: '2.0.0-SINGULARITY',
    total_notebooks: 5,
    worldtree_root_uuid: WORLDTREE_ROOT_UUID,
    categories: ['SOVEREIGN_ROUND_TABLE', 'CAMELOT_SYSTEMS_ARCHITECTURE', 'MARKETING_WEALTH_BRAND'],
    notebooks: {
      '28d49148-28db-438d-a299-61456fdfdefc': {
        id: '28d49148-28db-438d-a299-61456fdfdefc',
        title: 'Sovereign_Workspace: SIR HELIOS',
        category: 'SOVEREIGN_ROUND_TABLE',
        knight_id: 'SIR_HELIOS',
        is_sovereign_workspace: true,
        canonical_uuid: '28d49148-28db-438d-a299-61456fdfdefc',
        anchor_tether: WORLDTREE_ROOT_UUID,
        status: 'ACTIVE_SOVEREIGN_HUB',
        domain_tags: ['sir_helios', 'bifrost', 'telemetry', 'cloudbrain'],
        sources_live: 62,
        last_seen_live: '2026-12-13T18:17:32Z',
      },
      'aaaa1111-1111-4111-8111-111111111111': {
        id: 'aaaa1111-1111-4111-8111-111111111111',
        title: 'HeadArtworks Brand Commerce Hub',
        category: 'MARKETING_WEALTH_BRAND',
        knight_id: 'LADY_AURELIA',
        is_sovereign_workspace: true,
        canonical_uuid: 'aaaa1111-1111-4111-8111-111111111111',
        anchor_tether: WORLDTREE_ROOT_UUID,
        status: 'ACTIVE_SOVEREIGN_HUB',
        domain_tags: ['headartworks', 'shopify', 'fragrance', 'commerce', 'brand'],
        sources_live: 40,
        last_seen_live: '2026-12-28T00:00:00Z',
      },
      'bbbb2222-2222-4222-8222-222222222222': {
        id: 'bbbb2222-2222-4222-8222-222222222222',
        title: 'HeadArtworks Fragrance Shopify Notes',
        category: 'MARKETING_WEALTH_BRAND',
        knight_id: 'HEADARTWORKS_NOTES',
        is_sovereign_workspace: false,
        canonical_uuid: 'bbbb2222-2222-4222-8222-222222222222',
        anchor_tether: WORLDTREE_ROOT_UUID,
        status: 'ACTIVE_SOVEREIGN_HUB',
        domain_tags: ['headartworks', 'shopify', 'fragrance', 'commerce'],
        sources_live: 18,
        last_seen_live: '2026-12-28T00:00:00Z',
      },
      'cccc3333-3333-4333-8333-333333333333': {
        id: 'cccc3333-3333-4333-8333-333333333333',
        title: 'Bifrost Mega Archive',
        category: 'CAMELOT_SYSTEMS_ARCHITECTURE',
        knight_id: 'BIFROST',
        is_sovereign_workspace: true,
        canonical_uuid: 'cccc3333-3333-4333-8333-333333333333',
        anchor_tether: WORLDTREE_ROOT_UUID,
        status: 'ACTIVE_SOVEREIGN_HUB',
        domain_tags: ['bifrost', 'omnirouter', 'gateway'],
        sources_live: 240,
        last_seen_live: '2026-12-28T00:00:00Z',
      },
      [WORLDTREE_ROOT_UUID]: {
        id: WORLDTREE_ROOT_UUID,
        title: 'Sir Boris Shared Root Entry',
        category: 'SOVEREIGN_ROUND_TABLE',
        knight_id: 'SIR_BORIS',
        is_sovereign_workspace: false,
        canonical_uuid: WORLDTREE_ROOT_UUID,
        anchor_tether: WORLDTREE_ROOT_UUID,
        status: 'ACTIVE_SOVEREIGN_HUB',
        domain_tags: ['sir_boris', 'architecture'],
        sources_live: 12,
        last_seen_live: '2026-12-28T00:00:00Z',
      },
    },
  };

  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  return { dir, manifestPath, openNotebookDir, manifest };
}

describe('WorldTreeLivingOptimizer & CloudBrain Consolidator', () => {
  let fixture: ReturnType<typeof createOptimizerFixture>;

  beforeEach(() => {
    fixture = createOptimizerFixture();
  });

  afterEach(() => {
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  });

  it('triggers autonomous clean at 50 sources, removes <=10 duplicates, and compacts Grade C into Merlin TOON Crystal', async () => {
    expect(DEFAULT_CLEAN_SOURCE_THRESHOLD).toBe(50);

    const entries = [];
    // 45 aligned entries
    for (let i = 0; i < 45; i += 1) {
      entries.push({
        knight_id: 'SIR_HELIOS',
        title: `Helios Bifrost Telemetry Snapshot ${i}`,
        content: `Sir Helios telemetry bifrost cloudbrain checkpoint ${i}`,
      });
    }
    // 4 Grade C borderline compaction candidates (moderate overlap + legacy .py ref)
    for (let i = 0; i < 4; i += 1) {
      entries.push({
        knight_id: 'SIR_HELIOS',
        title: `Legacy Bifrost Note ${i}`,
        content: `Bifrost telemetry script control_plane/legacy_${i}.py notes`,
      });
    }
    // 3 exact SHA-256 duplicates -> total 52 >= 50
    for (let i = 0; i < 3; i += 1) {
      entries.push({
        knight_id: 'SIR_HELIOS',
        title: 'Helios Bifrost Telemetry Snapshot 0',
        content: 'Sir Helios telemetry bifrost cloudbrain checkpoint 0',
      });
    }

    fs.writeFileSync(
      path.join(fixture.openNotebookDir, 'sir_helios_tissue.json'),
      JSON.stringify(entries, null, 2),
      'utf8',
    );

    const cascade = new WorldTreeCloudBrainCascade({
      manifestPath: fixture.manifestPath,
      openNotebookDir: fixture.openNotebookDir,
    });
    const optimizer = new WorldTreeLivingOptimizer(cascade);

    const receipt = await optimizer.optimizeKnightTissue('SIR_HELIOS');
    expect(receipt.triggeredByThreshold).toBe(true);
    expect(receipt.sourcesBefore).toBe(52);
    expect(receipt.duplicatesRemoved).toBe(3);
    expect(receipt.crystalCompacted).toBe(true);
    expect(receipt.crystalTitle).toContain('νKG_CRYSTAL');
    expect(receipt.sourcesAfter).toBeLessThan(receipt.sourcesBefore);
  });

  it('activates //alpha-omega distiller autonomously at 150 sources and appends Symbolect glyph to Master_Compendium.md', async () => {
    const entries = [];
    for (let i = 0; i < 152; i += 1) {
      entries.push({
        knight_id: 'SIR_HELIOS',
        title: `Helios CloudBrain Source ${i}`,
        content: `Sir Helios bifrost telemetry cloudbrain architecture entry ${i}`,
      });
    }
    fs.writeFileSync(
      path.join(fixture.openNotebookDir, 'sir_helios_tissue.json'),
      JSON.stringify(entries, null, 2),
      'utf8',
    );

    const compendiumPath = path.join(fixture.dir, 'Master_Compendium.md');
    const cascade = new WorldTreeCloudBrainCascade({
      manifestPath: fixture.manifestPath,
      openNotebookDir: fixture.openNotebookDir,
    });
    const optimizer = new WorldTreeLivingOptimizer(cascade, {
      masterCompendiumPath: compendiumPath,
    });

    const receipt = await optimizer.optimizeKnightTissue('SIR_HELIOS');
    expect(receipt.alphaOmegaDistilled).toBe(true);
    expect(receipt.alphaOmegaGlyph).toContain('Ω_ALPHA_OMEGA_DISTILLER:150_SRC');
    expect(receipt.compendiumUpdated).toBe(true);
    expect(optimizer.getStatus().totalAlphaOmegaDistillations).toBe(1);

    const compendium = fs.readFileSync(compendiumPath, 'utf8');
    expect(compendium).toContain('Ω_ALPHA_OMEGA_DISTILLER:150_SRC');
    expect(compendium).toContain('HUB:SIR_HELIOS');
  });

  it('enforces Anya L7 Iron Gate when duplicates > 10 or off-Northstar drift requires Mitosis', async () => {
    const entries = [];
    // 12 exact duplicates (> 10 Iron Gate cap)
    for (let i = 0; i < 13; i += 1) {
      entries.push({
        knight_id: 'SIR_HELIOS',
        title: 'Duplicate Entry',
        content: 'Sir Helios bifrost telemetry cloudbrain duplicate payload',
      });
    }
    // 16 completely off-Northstar drifted entries -> triggers Mitosis
    for (let i = 0; i < 16; i += 1) {
      entries.push({
        knight_id: 'SIR_HELIOS',
        title: `Unrelated Sourdough Recipe ${i}`,
        content: `Fermentation hydration baking flour yeast crumb ${i}`,
      });
    }

    fs.writeFileSync(
      path.join(fixture.openNotebookDir, 'sir_helios_tissue.json'),
      JSON.stringify(entries, null, 2),
      'utf8',
    );

    const cascade = new WorldTreeCloudBrainCascade({
      manifestPath: fixture.manifestPath,
      openNotebookDir: fixture.openNotebookDir,
    });
    const optimizer = new WorldTreeLivingOptimizer(cascade);

    const receipt = await optimizer.optimizeKnightTissue('SIR_HELIOS');
    expect(receipt.duplicatesRemoved).toBe(10); // capped autonomously at 10
    expect(receipt.proposalsStaged.length).toBeGreaterThanOrEqual(2);

    const pending = optimizer.listProposals('PENDING_HITL');
    expect(pending.some((p) => p.kind === 'PRUNE_OVER_LIMIT')).toBe(true);
    expect(pending.some((p) => p.kind === 'MITOSIS_SPLIT')).toBe(true);

    // Approve the Mitosis proposal via Anya L7 Iron Gate
    const mitosisProp = pending.find((p) => p.kind === 'MITOSIS_SPLIT');
    expect(mitosisProp).toBeDefined();
    if (mitosisProp) {
      const executed = await optimizer.approveProposal(mitosisProp.proposalId, '//GO verified');
      expect(executed.status).toBe('EXECUTED');
    }
  });

  it('detects likewise notebooks for consolidation and root UUID overloads across CloudBrain manifest', () => {
    const candidates = findLikewiseMergeCandidates(fixture.manifest);
    expect(candidates.length).toBe(1);
    expect(candidates[0]?.masterUuid).toBe('aaaa1111-1111-4111-8111-111111111111');
    expect(candidates[0]?.sisterUuids).toContain('bbbb2222-2222-4222-8222-222222222222');
    expect(candidates[0]?.combinedSources).toBe(58);

    const audit = auditCloudBrainManifest(fixture.manifest, {
      cleanThreshold: 50,
      nowMs: Date.parse('2026-12-29T00:00:00Z'),
    });
    expect(audit.overCleanThresholdCount).toBe(2); // SIR_HELIOS (62) + BIFROST (240)
    expect(audit.overMitosisWarningCount).toBe(1); // BIFROST (240 >= 225)
    expect(audit.rootUuidOverloads.length).toBe(1); // SIR_BORIS sharing root UUID
    expect(audit.staleManifestCount).toBe(1); // SIR_HELIOS last_seen 2026-12-13

    // Verify reconcileManifest() resolves root overload + absorbs likewise sisters idempotently
    const cascade = new WorldTreeCloudBrainCascade({
      manifestPath: fixture.manifestPath,
      openNotebookDir: fixture.openNotebookDir,
    });
    const optimizer = new WorldTreeLivingOptimizer(cascade);
    const reconciled = optimizer.reconcileManifest(true);
    expect(reconciled.rootFixed).toBe(true);
    expect(reconciled.mergedGroups).toBe(1);
    expect(reconciled.sistersAbsorbed).toBe(1);

    const reloaded = cascade.loadManifest(true);
    expect(reloaded).not.toBeNull();
    if (reloaded) {
      const afterAudit = auditCloudBrainManifest(reloaded, { cleanThreshold: 50 });
      expect(afterAudit.likewiseMergeCandidates.length).toBe(0);
      expect(afterAudit.rootUuidOverloads.length).toBe(0);
      expect(afterAudit.staleManifestCount).toBe(0);
    }
  });

  it('supports hybrid Tier 3 + Tier 4 query mode while still enforcing SIR_GHOST air-gap', async () => {
    fs.writeFileSync(
      path.join(fixture.openNotebookDir, 'sir_helios_tissue.json'),
      JSON.stringify([
        {
          knight_id: 'SIR_HELIOS',
          title: 'Local Bifrost Tissue',
          content: 'Bifrost telemetry local context for hybrid synthesis',
        },
      ]),
      'utf8',
    );

    let relayCalls = 0;
    const mockFetch: typeof fetch = async () => {
      relayCalls += 1;
      return new Response(
        JSON.stringify({ answer: 'Tier 4 NotebookLM live synthesis for Bifrost telemetry' }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const cascade = new WorldTreeCloudBrainCascade({
      manifestPath: fixture.manifestPath,
      openNotebookDir: fixture.openNotebookDir,
      cloudBrainRelayUrl: 'http://127.0.0.1:8899',
      fetchImpl: mockFetch,
    });

    const hybrid = await cascade.query({
      query: 'Bifrost telemetry synthesis',
      knightId: 'SIR_HELIOS',
      forceTier4: true,
    });
    expect(hybrid.resolvedTier).toBe('tier4_cloudbrain');
    expect(hybrid.hits.length).toBe(2); // Tier 4 + Tier 3 merged
    expect(relayCalls).toBe(1);

    // SIR_GHOST air-gap must still block Tier 4 even if forceTier4 is true
    const secretQuery = await cascade.query({
      query: 'Bifrost telemetry with api_key secret',
      knightId: 'SIR_HELIOS',
      forceTier4: true,
    });
    expect(secretQuery.airGapped).toBe(true);
    expect(secretQuery.resolvedTier).toBe('tier3_vfs');
    expect(relayCalls).toBe(1); // Relay was NOT called
  });

  it('exposes /v1/worldtree/optimizer/* and /rollup HTTP endpoints with auth gate', async () => {
    fs.writeFileSync(
      path.join(fixture.openNotebookDir, 'sir_helios_tissue.json'),
      JSON.stringify([
        {
          knight_id: 'SIR_HELIOS',
          title: 'Milestone 2075',
          content: 'Bifrost Empire + 9router + World Tree 4-tier cascade verified.',
          updated_at: '2026-12-29T00:00:00Z',
        },
      ]),
      'utf8',
    );

    const cascade = new WorldTreeCloudBrainCascade({
      manifestPath: fixture.manifestPath,
      openNotebookDir: fixture.openNotebookDir,
    });
    const optimizer = new WorldTreeLivingOptimizer(cascade);

    const app = express();
    app.use(express.json());
    const guard: express.RequestHandler = (req, res, next) => {
      if (req.header('x-operator-token') !== 'opt-token') {
        res.status(401).json({ error: 'UNAUTHORIZED' });
        return;
      }
      next();
    };
    app.use('/v1/worldtree', createWorldTreeRouter(cascade, { requireOperator: guard, optimizer }));

    const srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const { port } = srv.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}/v1/worldtree`;
    const headers = { 'content-type': 'application/json', 'x-operator-token': 'opt-token' };

    try {
      const unauth = await fetch(`${base}/optimizer/status`);
      expect(unauth.status).toBe(401);

      const sweepRes = await fetch(`${base}/optimizer/sweep`, { method: 'POST', headers });
      expect(sweepRes.status).toBe(200);
      const sweepBody = (await sweepRes.json()) as {
        audit: { likewiseMergeCandidates: unknown[]; overCleanThresholdCount: number };
      };
      expect(sweepBody.audit.overCleanThresholdCount).toBe(2);
      expect(sweepBody.audit.likewiseMergeCandidates.length).toBe(1);

      const verifyRes = await fetch(`${base}/optimizer/verify`, { method: 'POST', headers });
      expect(verifyRes.status).toBe(200);
      const verifyBody = (await verifyRes.json()) as {
        checkedCount: number;
        needsCleanCount: number;
        needsMitosisCount: number;
      };
      expect(verifyBody.checkedCount).toBe(5);
      expect(verifyBody.needsCleanCount).toBe(1);
      expect(verifyBody.needsMitosisCount).toBe(1);

      const rollupRes = await fetch(`${base}/rollup`, { method: 'POST', headers });
      expect(rollupRes.status).toBe(201);
      const rollupBody = (await rollupRes.json()) as { ok: boolean; entriesIncluded: number };
      expect(rollupBody.ok).toBe(true);
      expect(rollupBody.entriesIncluded).toBe(1);
    } finally {
      optimizer.stop();
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });
});
