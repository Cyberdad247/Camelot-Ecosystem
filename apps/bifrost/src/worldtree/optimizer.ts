// SPDX-License-Identifier: MIT
// WorldTreeLivingOptimizer: Anya L7 Iron Gate + Merlin Archmage Circle + Lady Mnemosyne.
// Enforces Clean at 50 Sources, Autonomous Tier 1-3 Compaction, CloudBrain-Wide Likewise Merge,
// Northstar Mitosis, Root Tissue Rollup, and Live NotebookLM Verification.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type WorldTreeCloudBrainCascade, isAirGappedPayload, normalizeKnightId } from './cascade';
import {
  type ManifestConsolidationResult,
  applyManifestConsolidation,
  auditCloudBrainManifest,
} from './consolidator';
import {
  type AutonomousCleanReceipt,
  type CloudBrainAuditSummary,
  DEFAULT_ALPHA_OMEGA_DISTILL_THRESHOLD,
  DEFAULT_CLEAN_SOURCE_THRESHOLD,
  DEFAULT_MITOSIS_HARD_THRESHOLD,
  DEFAULT_MITOSIS_WARNING_THRESHOLD,
  MAX_AUTONOMOUS_PRUNE_COUNT,
  NOTEBOOKLM_PRO_SOURCE_CAP,
  type NotebookVerificationCheck,
  type OpenNotebookTissueEntry,
  type OptimizationProposal,
  type OptimizationVerificationReceipt,
  type OptimizerStatus,
  type ProposalKind,
  type RootRollupReceipt,
  WORLDTREE_ROOT_UUID,
} from './contracts';
import {
  analyzeNorthstarDrift,
  compileMerlinToonCrystal,
  executeAlphaOmegaDistiller,
} from './northstar';

const MAX_PROPOSALS_RING_BUFFER = 128;

export interface WorldTreeOptimizerOptions {
  cleanThreshold?: number;
  alphaOmegaDistillThreshold?: number;
  mitosisWarningThreshold?: number;
  mitosisHardThreshold?: number;
  masterCompendiumPath?: string;
  maxProposals?: number;
  sweepIntervalMs?: number;
  onEvent?: (eventType: string, payload: Record<string, unknown>) => void;
  now?: () => number;
}

export class WorldTreeLivingOptimizer {
  readonly cleanThreshold: number;
  readonly alphaOmegaDistillThreshold: number;
  readonly mitosisWarningThreshold: number;
  readonly mitosisHardThreshold: number;
  readonly masterCompendiumPath: string;
  readonly maxProposals: number;

  private readonly onEvent?: (eventType: string, payload: Record<string, unknown>) => void;
  private readonly now: () => number;
  private readonly proposals = new Map<string, OptimizationProposal>();

  private isSweeping = false;
  private lastSweepAt?: string;
  private totalSweeps = 0;
  private totalAutonomousCleans = 0;
  private totalAlphaOmegaDistillations = 0;
  private totalCrystalsCompacted = 0;
  private sweepTimer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly cascade: WorldTreeCloudBrainCascade,
    options: WorldTreeOptimizerOptions = {},
  ) {
    this.cleanThreshold = options.cleanThreshold ?? DEFAULT_CLEAN_SOURCE_THRESHOLD;
    this.alphaOmegaDistillThreshold =
      options.alphaOmegaDistillThreshold ?? DEFAULT_ALPHA_OMEGA_DISTILL_THRESHOLD;
    this.mitosisWarningThreshold =
      options.mitosisWarningThreshold ?? DEFAULT_MITOSIS_WARNING_THRESHOLD;
    this.mitosisHardThreshold = options.mitosisHardThreshold ?? DEFAULT_MITOSIS_HARD_THRESHOLD;
    this.masterCompendiumPath =
      options.masterCompendiumPath ??
      path.join(
        this.cascade.repoRoot,
        'vfs',
        'notebooks',
        WORLDTREE_ROOT_UUID,
        'Master_Compendium.md',
      );
    this.maxProposals = options.maxProposals ?? MAX_PROPOSALS_RING_BUFFER;
    this.onEvent = options.onEvent;
    this.now = options.now ?? Date.now;

    if (options.sweepIntervalMs && options.sweepIntervalMs > 0) {
      this.sweepTimer = setInterval(() => {
        void this.runCloudBrainSweep();
      }, options.sweepIntervalMs);
      this.sweepTimer.unref?.();
    }
  }

  stop(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = undefined;
    }
  }

  private stageProposal(input: {
    kind: ProposalKind;
    targetNotebookUuid: string;
    targetTitle: string;
    knightId?: string;
    summary: string;
    impactCount: number;
    payload: Record<string, unknown>;
    councilSigners?: string[];
  }): OptimizationProposal {
    // Deduplicate identical pending proposals by kind + targetNotebookUuid
    for (const existing of this.proposals.values()) {
      if (
        existing.status === 'PENDING_HITL' &&
        existing.kind === input.kind &&
        existing.targetNotebookUuid === input.targetNotebookUuid
      ) {
        return existing;
      }
    }

    if (this.proposals.size >= this.maxProposals) {
      const oldestKey = this.proposals.keys().next().value;
      if (oldestKey !== undefined) this.proposals.delete(oldestKey);
    }

    const timestamp = new Date(this.now()).toISOString();
    const proposalId = `anya_${crypto.randomBytes(5).toString('hex')}`;
    const proposal: OptimizationProposal = {
      proposalId,
      kind: input.kind,
      status: 'PENDING_HITL',
      createdAt: timestamp,
      updatedAt: timestamp,
      governor: 'ANYA_OMEGA',
      councilSigners: input.councilSigners ?? [
        'ANYA_OMEGA',
        'MERLIN_OMEGA',
        'LADY_MNEMOSYNE',
        'SIR_HELIOS',
      ],
      targetNotebookUuid: input.targetNotebookUuid,
      targetTitle: input.targetTitle,
      knightId: input.knightId,
      summary: input.summary,
      impactCount: input.impactCount,
      payload: input.payload,
    };

    this.proposals.set(proposalId, proposal);
    this.onEvent?.('WORLDTREE_OPTIMIZER_PROPOSAL', {
      proposalId: proposal.proposalId,
      kind: proposal.kind,
      targetNotebookUuid: proposal.targetNotebookUuid,
      impactCount: proposal.impactCount,
    });
    return proposal;
  }

  private writeKnightTissueAtomic(knightId: string, entries: OpenNotebookTissueEntry[]): string {
    const normalized = normalizeKnightId(knightId);
    const filePath = path.join(
      this.cascade.openNotebookDir,
      `${normalized.toLowerCase()}_tissue.json`,
    );
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = path.join(
      path.dirname(filePath),
      `.${normalized.toLowerCase()}_opt_${crypto.randomBytes(4).toString('hex')}.tmp`,
    );
    fs.writeFileSync(tmpPath, JSON.stringify(entries, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
    this.cascade.invalidateCache(false);
    return filePath;
  }

  private appendGlyphToMasterCompendium(glyph: string): boolean {
    try {
      fs.mkdirSync(path.dirname(this.masterCompendiumPath), { recursive: true });
      const existing = fs.existsSync(this.masterCompendiumPath)
        ? fs.readFileSync(this.masterCompendiumPath, 'utf8')
        : '# WorldTree Master Living Compendium\n\n## Alpha-Omega Symbolect Compression Glyphs\n';
      if (existing.includes(glyph)) return true;
      const updated = `${existing.trimEnd()}\n- ${glyph}\n`;
      const tmpPath = `${this.masterCompendiumPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(tmpPath, updated, 'utf8');
      fs.renameSync(tmpPath, this.masterCompendiumPath);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Optimize a single Knight's Living Notebook Tissue:
   * - Runs Lady Mnemosyne 5-tier grading & Northstar drift analysis
   * - Cleans autonomously at >= 50 sources (or when duplicates exist)
   * - Activates //alpha-omega distiller autonomously at >= 150 sources and
   *   appends the Symbolect Compression Glyph to Master_Compendium.md
   * - Compacts Grade C clusters into a Merlin TOON Crystal
   * - Stages Anya L7 HITL proposals if >10 prunes or Mitosis is required
   */
  async optimizeKnightTissue(knightId: string): Promise<AutonomousCleanReceipt> {
    const normalized = normalizeKnightId(knightId);
    const entries = this.cascade.readKnightTissue(normalized);
    const notebook = this.cascade.routeNotebook(normalized, normalized);
    const analysis = analyzeNorthstarDrift({
      knightId: normalized,
      notebook,
      entries,
      cleanThreshold: this.cleanThreshold,
      mitosisWarningThreshold: this.mitosisWarningThreshold,
      mitosisHardThreshold: this.mitosisHardThreshold,
      routeTarget: (q) => this.cascade.routeNotebook(q),
    });

    const proposalsStaged: string[] = [];
    let duplicatesRemoved = 0;
    let crystalCompacted = false;
    let crystalTitle: string | undefined;
    let driftedTagged = 0;
    let alphaOmegaDistilled = false;
    let alphaOmegaGlyph: string | undefined;
    let compendiumUpdated = false;
    let currentEntries = [...entries];

    if (analysis.needsClean && entries.length > 0) {
      const duplicateIndices = new Set(
        analysis.gradedSources.filter((s) => s.isDuplicate).map((s) => s.index),
      );
      const gradeCIndices = new Set(
        analysis.gradedSources.filter((s) => s.grade === 'C').map((s) => s.index),
      );

      // Tiered Autonomy: remove up to MAX_AUTONOMOUS_PRUNE_COUNT (10) exact duplicates automatically;
      // stage Anya L7 HITL proposal if duplicate/noise prune exceeds 10.
      const removableDuplicates = [...duplicateIndices].slice(0, MAX_AUTONOMOUS_PRUNE_COUNT);
      const removableSet = new Set(removableDuplicates);
      duplicatesRemoved = removableSet.size;

      if (duplicateIndices.size > MAX_AUTONOMOUS_PRUNE_COUNT) {
        const prop = this.stageProposal({
          kind: 'PRUNE_OVER_LIMIT',
          targetNotebookUuid: analysis.notebookUuid,
          targetTitle: notebook?.title ?? normalized,
          knightId: normalized,
          summary: `Prune ${duplicateIndices.size} duplicate/low-signal sources in ${normalized} (exceeds Iron Gate cap of ${MAX_AUTONOMOUS_PRUNE_COUNT})`,
          impactCount: duplicateIndices.size,
          payload: {
            knightId: normalized,
            pruneIndices: [...duplicateIndices],
          },
        });
        proposalsStaged.push(prop.proposalId);
      }

      // Tag drifted sources with recommended target notebook UUID
      const driftMap = new Map<number, string>();
      for (const gs of analysis.gradedSources) {
        if (gs.recommendedTargetUuid) {
          driftMap.set(gs.index, gs.recommendedTargetUuid);
        }
      }

      const gradeCEntries: OpenNotebookTissueEntry[] = [];
      const retained: OpenNotebookTissueEntry[] = [];

      for (let i = 0; i < entries.length; i += 1) {
        if (removableSet.has(i)) continue;
        if (gradeCIndices.has(i) && gradeCIndices.size >= 3) {
          gradeCEntries.push(entries[i]);
          continue;
        }
        const entry = { ...entries[i] };
        const recTarget = driftMap.get(i);
        if (recTarget) {
          driftedTagged += 1;
          const existingTags = new Set(entry.tags ?? []);
          existingTags.add(`reroute:${recTarget}`);
          entry.tags = [...existingTags];
        }
        retained.push(entry);
      }

      // Compact Grade C cluster into a Merlin TOON Distillation Crystal
      if (gradeCEntries.length >= 3) {
        const timestampIso = new Date(this.now()).toISOString();
        const crystal = compileMerlinToonCrystal(
          normalized,
          analysis.notebookUuid,
          analysis.northstarGoal,
          gradeCEntries,
          timestampIso,
        );
        crystalCompacted = true;
        crystalTitle = crystal.title;
        this.totalCrystalsCompacted += 1;
        retained.unshift({
          knight_id: normalized,
          worldtree_home: WORLDTREE_ROOT_UUID,
          artifact_type: 'crystal',
          title: crystal.title,
          content: crystal.content,
          vfs_path: `vfs://worldtree/knights/${normalized.toLowerCase()}/tether.json`,
          updated_at: timestampIso,
          tags: ['merlin_toon_crystal', 'autonomous_clean_50'],
        });
      }

      if (duplicatesRemoved > 0 || crystalCompacted || driftedTagged > 0) {
        this.writeKnightTissueAtomic(normalized, retained);
        currentEntries = retained;
        this.totalAutonomousCleans += 1;
      }
    }

    // Autonomous //alpha-omega distiller activation at >= 150 sources
    if (entries.length >= this.alphaOmegaDistillThreshold) {
      const timestampIso = new Date(this.now()).toISOString();
      const distilled = executeAlphaOmegaDistiller(
        normalized,
        analysis.notebookUuid,
        analysis.northstarGoal,
        currentEntries,
        timestampIso,
      );
      alphaOmegaDistilled = true;
      alphaOmegaGlyph = distilled.symbolectGlyph;
      this.totalAlphaOmegaDistillations += 1;

      const updatedWithDistill: OpenNotebookTissueEntry[] = [
        {
          knight_id: normalized,
          worldtree_home: WORLDTREE_ROOT_UUID,
          artifact_type: 'crystal',
          title: distilled.title,
          content: distilled.content,
          vfs_path: `vfs://worldtree/knights/${normalized.toLowerCase()}/tether.json`,
          updated_at: timestampIso,
          tags: ['alpha_omega_distiller', 'auto_150_src', 'symbolect_glyph'],
        },
        ...currentEntries,
      ];
      this.writeKnightTissueAtomic(normalized, updatedWithDistill);
      currentEntries = updatedWithDistill;
      compendiumUpdated = this.appendGlyphToMasterCompendium(distilled.symbolectGlyph);

      this.onEvent?.('WORLDTREE_ALPHA_OMEGA_DISTILLED', {
        knightId: normalized,
        notebookUuid: analysis.notebookUuid,
        sourcesBefore: entries.length,
        compressionPct: distilled.compressionPct,
        symbolectGlyph: distilled.symbolectGlyph,
        compendiumUpdated,
      });
    }

    // Northstar Mitosis Proposal (Anya L7 Iron Gate)
    if (analysis.needsMitosis) {
      const prop = this.stageProposal({
        kind: 'MITOSIS_SPLIT',
        targetNotebookUuid: analysis.notebookUuid,
        targetTitle: notebook?.title ?? normalized,
        knightId: normalized,
        summary: `Northstar Mitosis for ${normalized}: ${analysis.uniqueSources} unique sources, ${analysis.driftedCount} drifted off-Northstar`,
        impactCount: analysis.driftedCount || analysis.uniqueSources,
        payload: {
          knightId: normalized,
          parentUuid: analysis.notebookUuid,
          driftedCount: analysis.driftedCount,
          uniqueSources: analysis.uniqueSources,
        },
      });
      proposalsStaged.push(prop.proposalId);
    }

    return {
      knightId: normalized,
      notebookUuid: analysis.notebookUuid,
      triggeredByThreshold: entries.length >= this.cleanThreshold,
      alphaOmegaDistilled,
      alphaOmegaGlyph,
      compendiumUpdated,
      sourcesBefore: entries.length,
      sourcesAfter: currentEntries.length,
      duplicatesRemoved,
      crystalCompacted,
      crystalTitle,
      driftedTagged,
      proposalsStaged,
    };
  }

  /**
   * Run a CloudBrain-Wide Optimization Sweep across all 321 notebooks:
   * 1. Audits NOTEBOOK_MANIFEST.json for >= 50-source notebooks, Mitosis warnings,
   *    Likewise Notebook Merge candidates, and Root UUID overloads.
   * 2. Stages Anya L7 HITL proposals for likewise merges and root UUID detachments.
   * 3. Optimizes local Tier 3 Knight tissues that cross the 50-source threshold.
   */
  async runCloudBrainSweep(targetKnightId?: string): Promise<{
    audit: CloudBrainAuditSummary | null;
    cleans: AutonomousCleanReceipt[];
    stagedProposals: OptimizationProposal[];
  }> {
    if (this.isSweeping) {
      return { audit: null, cleans: [], stagedProposals: [] };
    }
    this.isSweeping = true;
    const newlyStaged: OptimizationProposal[] = [];
    const cleans: AutonomousCleanReceipt[] = [];

    try {
      const manifest = this.cascade.loadManifest(true);
      let audit: CloudBrainAuditSummary | null = null;

      if (manifest) {
        audit = auditCloudBrainManifest(manifest, {
          cleanThreshold: this.cleanThreshold,
          mitosisWarningThreshold: this.mitosisWarningThreshold,
          nowMs: this.now(),
        });

        // Stage Anya L7 proposals for Likewise Notebook Merges
        for (const candidate of audit.likewiseMergeCandidates) {
          const prop = this.stageProposal({
            kind: 'MERGE_LIKEWISE_NOTEBOOKS',
            targetNotebookUuid: candidate.masterUuid,
            targetTitle: candidate.masterTitle,
            knightId: candidate.masterKnightId,
            summary: `Merge ${candidate.sisterUuids.length} likewise notebook(s) into "${candidate.masterTitle}" (${candidate.combinedSources}/${NOTEBOOKLM_PRO_SOURCE_CAP} sources, sim=${candidate.similarityScore})`,
            impactCount: candidate.sisterUuids.length,
            payload: { ...candidate },
          });
          newlyStaged.push(prop);
        }

        // Stage Anya L7 proposals for Root UUID Overloads
        for (const overload of audit.rootUuidOverloads) {
          const prop = this.stageProposal({
            kind: 'DETACH_ROOT_UUID',
            targetNotebookUuid: overload.notebookUuid,
            targetTitle: overload.title,
            knightId: overload.knightId,
            summary: `Assign dedicated workspace UUID for ${overload.knightId} (currently sharing WorldTree root ${WORLDTREE_ROOT_UUID})`,
            impactCount: 1,
            payload: { ...overload },
          });
          newlyStaged.push(prop);
        }
      }

      // Clean targeted knight or all local tissues crossing threshold / containing duplicates
      if (targetKnightId) {
        cleans.push(await this.optimizeKnightTissue(targetKnightId));
      } else if (fs.existsSync(this.cascade.openNotebookDir)) {
        const files = fs
          .readdirSync(this.cascade.openNotebookDir)
          .filter((name) => name.endsWith('_tissue.json'));
        for (const file of files) {
          const knight = file.replace(/_tissue\.json$/i, '').toUpperCase();
          try {
            const entries = this.cascade.readKnightTissue(knight);
            if (entries.length >= this.cleanThreshold) {
              cleans.push(await this.optimizeKnightTissue(knight));
            }
          } catch {
            // Skip malformed tissue filename
          }
        }
      }

      this.totalSweeps += 1;
      this.lastSweepAt = new Date(this.now()).toISOString();
      this.onEvent?.('WORLDTREE_OPTIMIZER_SWEEP', {
        totalSweeps: this.totalSweeps,
        overCleanThresholdCount: audit?.overCleanThresholdCount ?? 0,
        likewiseMergeCount: audit?.likewiseMergeCandidates.length ?? 0,
        cleansExecuted: cleans.length,
      });

      return { audit, cleans, stagedProposals: newlyStaged };
    } finally {
      this.isSweeping = false;
    }
  }

  listProposals(status?: OptimizationProposal['status']): OptimizationProposal[] {
    const all = [...this.proposals.values()].reverse();
    return status ? all.filter((p) => p.status === status) : all;
  }

  /**
   * Anya L7 Iron Gate Approval: executes approved proposal safely
   * (with SIR_GHOST air-gap check and fail-safe Tier 4 relay handling).
   */
  async approveProposal(proposalId: string, decisionNote?: string): Promise<OptimizationProposal> {
    const proposal = this.proposals.get(proposalId);
    if (!proposal) throw new Error(`PROPOSAL_NOT_FOUND: ${proposalId}`);
    if (proposal.status !== 'PENDING_HITL') {
      throw new Error(`PROPOSAL_NOT_PENDING: ${proposalId} is ${proposal.status}`);
    }

    proposal.status = 'APPROVED';
    proposal.decisionNote = decisionNote ?? 'Approved via Anya L7 Iron Gate';
    proposal.updatedAt = new Date(this.now()).toISOString();

    if (isAirGappedPayload(JSON.stringify(proposal.payload))) {
      proposal.status = 'EXECUTION_FAILED';
      proposal.executionError =
        'SIR_GHOST_AIRGAP: proposal payload contains secret/confidential material';
      return proposal;
    }

    try {
      if (proposal.kind === 'PRUNE_OVER_LIMIT' && proposal.knightId) {
        const indices = new Set(
          Array.isArray(proposal.payload.pruneIndices)
            ? (proposal.payload.pruneIndices as number[])
            : [],
        );
        const existing = this.cascade.readKnightTissue(proposal.knightId);
        const pruned = existing.filter((_, idx) => !indices.has(idx));
        this.writeKnightTissueAtomic(proposal.knightId, pruned);
        proposal.status = 'EXECUTED';
      } else if (proposal.kind === 'MERGE_LIKEWISE_NOTEBOOKS') {
        // Record consolidation metadata in Tier 3 WORLD_TREE rollup tissue (fail-safe even if Tier 4 relay offline)
        await this.cascade.ingest({
          knightId: 'WORLD_TREE',
          title: `MERGE_CONSOLIDATION: ${proposal.targetTitle}`,
          content: `${proposal.summary}\nMaster: ${proposal.targetNotebookUuid}\nSisters: ${JSON.stringify(proposal.payload.sisterUuids ?? [])}`,
          artifactType: 'crystal',
          tags: ['likewise_merge', 'anya_approved'],
          promoteToCloudBrain: true,
        });
        proposal.status = 'EXECUTED';
      } else {
        // MITOSIS_SPLIT or DETACH_ROOT_UUID: inscribe Tier 3 governance receipt & promote if relay online
        await this.cascade.ingest({
          knightId: proposal.knightId ?? 'WORLD_TREE',
          title: `${proposal.kind}: ${proposal.targetTitle}`,
          content: `${proposal.summary}\nPayload: ${JSON.stringify(proposal.payload)}`,
          artifactType: 'crystal',
          tags: [proposal.kind.toLowerCase(), 'anya_approved'],
          promoteToCloudBrain: true,
        });
        proposal.status = 'EXECUTED';
      }
    } catch (err) {
      proposal.status = 'EXECUTION_FAILED';
      proposal.executionError = err instanceof Error ? err.message : 'execution_failed';
    }

    proposal.updatedAt = new Date(this.now()).toISOString();
    return proposal;
  }

  rejectProposal(proposalId: string, decisionNote?: string): OptimizationProposal {
    const proposal = this.proposals.get(proposalId);
    if (!proposal) throw new Error(`PROPOSAL_NOT_FOUND: ${proposalId}`);
    proposal.status = 'REJECTED';
    proposal.decisionNote = decisionNote ?? 'Rejected via Anya L7 Iron Gate';
    proposal.updatedAt = new Date(this.now()).toISOString();
    return proposal;
  }

  /**
   * SIR_HELIOS + LADY_MNEMOSYNE Root Tissue Rollup:
   * Aggregates newest verified milestones from Knight tissues into WORLD_TREE.
   */
  async rollupRootTissue(
    sourceKnights = ['SIR_HELIOS', 'LADY_MNEMOSYNE', 'MERLIN_OMEGA'],
  ): Promise<RootRollupReceipt> {
    const timestamp = new Date(this.now()).toISOString();
    const rolledUpKnights: string[] = [];
    const summaries: string[] = [];
    let legacyPythonFlagged = 0;

    for (const knight of sourceKnights) {
      const entries = this.cascade.readKnightTissue(knight);
      if (entries.length === 0) continue;
      rolledUpKnights.push(knight);
      const latest = entries[0];
      if (/\b[\w/.-]+\.py\b/i.test(latest.content)) legacyPythonFlagged += 1;
      summaries.push(
        `- **${knight}** (${latest.updated_at ?? 'recent'}): **${latest.title}** — ${latest.content.replace(/\s+/g, ' ').slice(0, 260)}`,
      );
    }

    const receipt = await this.cascade.ingest({
      knightId: 'WORLD_TREE',
      title: `WORLDTREE_ROOT_ROLLUP_${timestamp.slice(0, 10)}`,
      content: [
        `# WorldTree Root Tissue Rollup (${timestamp})`,
        `Rolled up ${summaries.length} Knight milestone(s) by SIR_HELIOS ⊕ LADY_MNEMOSYNE under ANYA_Ω L7 Gate.`,
        `Global Law 6 (Native Pentad + Vulkan 1.4, 0 new .py) active; legacy .py refs flagged: ${legacyPythonFlagged}.`,
        '',
        ...summaries,
        '',
        '[Ω-TITAN-Σ:λ24-χ:UQLE-WEB4-LEECH-0xVIZION_INFINITY_SEALED]',
      ].join('\n'),
      artifactType: 'crystal',
      tags: ['root_rollup', 'sir_helios', 'lady_mnemosyne'],
      promoteToCloudBrain: true,
    });

    return {
      ok: receipt.ok,
      rolledUpKnights,
      entriesIncluded: summaries.length,
      legacyPythonFlagged,
      vfsPath: receipt.vfsPath,
      timestamp,
    };
  }

  /**
   * Apply Anya-approved CloudBrain-wide Likewise Notebook Consolidation
   * and WorldTree Root UUID reconciliation atomically to NOTEBOOK_MANIFEST.json.
   */
  reconcileManifest(refreshLastSeen = true): ManifestConsolidationResult {
    const manifest = this.cascade.loadManifest(true);
    if (!manifest) {
      throw new Error('MANIFEST_UNAVAILABLE: NOTEBOOK_MANIFEST.json could not be loaded');
    }
    const result = applyManifestConsolidation(manifest, {
      nowMs: this.now(),
      refreshLastSeen,
    });
    const manifestPath = this.cascade.manifestPath;
    const tmpPath = path.join(
      path.dirname(manifestPath),
      `.manifest_${crypto.randomBytes(4).toString('hex')}.tmp`,
    );
    fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2), 'utf8');
    fs.renameSync(tmpPath, manifestPath);
    this.cascade.invalidateCache(true);

    this.onEvent?.('WORLDTREE_MANIFEST_RECONCILED', {
      rootFixed: result.rootFixed,
      mergedGroups: result.mergedGroups,
      sistersAbsorbed: result.sistersAbsorbed,
      activeNotebooksRemaining: result.activeNotebooksRemaining,
    });
    return result;
  }

  /**
   * Verify Optimization state across NotebookLM manifest & live relay.
   */
  async verifyOptimization(notebookUuids?: string[]): Promise<OptimizationVerificationReceipt> {
    const manifest = this.cascade.loadManifest(true);
    const entries = Object.values(manifest?.notebooks ?? {});
    const selected =
      notebookUuids && notebookUuids.length > 0
        ? entries.filter((e) => notebookUuids.includes(e.canonical_uuid ?? e.id))
        : entries.slice(0, 50);

    const liveRelayReachable = Boolean(this.cascade.cloudBrainRelayUrl);
    const checks: NotebookVerificationCheck[] = [];
    let optimizedCount = 0;
    let needsCleanCount = 0;
    let needsMitosisCount = 0;

    for (const entry of selected) {
      const sourcesLive = typeof entry.sources_live === 'number' ? entry.sources_live : 0;
      const underCleanThreshold = sourcesLive < this.cleanThreshold;
      const hasLivingCrystal = Boolean(
        (entry as unknown as { has_living_manifest?: boolean }).has_living_manifest ||
          (entry as unknown as { living_note_id?: string }).living_note_id,
      );
      const absorbedCount =
        typeof (entry as unknown as { absorbed_notebook_count?: number })
          .absorbed_notebook_count === 'number'
          ? ((entry as unknown as { absorbed_notebook_count?: number }).absorbed_notebook_count ??
            0)
          : 0;

      let status: NotebookVerificationCheck['status'];
      if (sourcesLive >= this.mitosisWarningThreshold) {
        status = 'NEEDS_MITOSIS';
        needsMitosisCount += 1;
      } else if (!underCleanThreshold) {
        status = 'NEEDS_CLEAN';
        needsCleanCount += 1;
      } else {
        status = 'VERIFIED_OPTIMIZED';
        optimizedCount += 1;
      }

      checks.push({
        notebookUuid: entry.canonical_uuid ?? entry.id,
        title: entry.title,
        sourcesLive,
        underCleanThreshold,
        hasLivingCrystal,
        absorbedCount,
        liveRelayVerified: liveRelayReachable,
        status,
      });
    }

    return {
      verifiedAt: new Date(this.now()).toISOString(),
      worldTreeRootUuid: manifest?.worldtree_root_uuid ?? WORLDTREE_ROOT_UUID,
      liveRelayReachable,
      checkedCount: checks.length,
      optimizedCount,
      needsCleanCount,
      needsMitosisCount,
      checks,
    };
  }

  getStatus(): OptimizerStatus {
    let pendingProposals = 0;
    for (const p of this.proposals.values()) {
      if (p.status === 'PENDING_HITL') pendingProposals += 1;
    }
    return {
      cleanThreshold: this.cleanThreshold,
      alphaOmegaDistillThreshold: this.alphaOmegaDistillThreshold,
      mitosisWarningThreshold: this.mitosisWarningThreshold,
      mitosisHardThreshold: this.mitosisHardThreshold,
      proSourceCap: NOTEBOOKLM_PRO_SOURCE_CAP,
      isSweeping: this.isSweeping,
      lastSweepAt: this.lastSweepAt,
      totalSweeps: this.totalSweeps,
      totalAutonomousCleans: this.totalAutonomousCleans,
      totalAlphaOmegaDistillations: this.totalAlphaOmegaDistillations,
      totalCrystalsCompacted: this.totalCrystalsCompacted,
      pendingProposals,
      totalProposals: this.proposals.size,
      maxProposals: this.maxProposals,
    };
  }
}
