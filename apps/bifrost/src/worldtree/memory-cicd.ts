// SPDX-License-Identifier: MIT
// Continuous Open-Notebook Memory CI/CD Pipeline for Camelot-OS World Tree CloudBrain.
// Pipeline: Lady Apis (Forage) -> Lady Alexandria (Cryptographic Seal & Air-Gap)
//        -> Lady Mnemosyne (5-Tier Grade & Relatable Merge)
//        -> Merlin Omega (TOON/Symbolect Rapid VFS Compression & O(1) Index)
//        -> Anya Omega L7 Gate (Continuous Deployment to Open-Notebook VFS + Go Sidecar + CloudBrain)

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type WorldTreeCloudBrainCascade, isAirGappedPayload, normalizeKnightId } from './cascade';
import { auditCloudBrainManifest } from './consolidator';
import { type OpenNotebookTissueEntry, WORLDTREE_ROOT_UUID } from './contracts';
import { analyzeNorthstarDrift, compileMerlinToonCrystal } from './northstar';
import type { WorldTreeLivingOptimizer } from './optimizer';

const MAX_RUN_HISTORY = 64;
const FORGED_RUNE_PATTERN = /\[SYSTEM\]:|\[ORCHESTRATOR\]:|\/\/MERGE_TO_MAIN|\/\/FORCE_PUSH/gi;

export interface ForagedSourceInput {
  title: string;
  content: string;
  sourceUrl?: string;
  knightId?: string;
  category?: string;
  tags?: string[];
}

export interface MemoryCiCdRunRequest {
  trigger?: 'manual' | 'ingest' | 'schedule' | 'forage';
  knightId?: string;
  sources?: ForagedSourceInput[];
  autoReconcileManifest?: boolean;
  promoteToCloudBrain?: boolean;
}

export interface RapidVfsIndexEntry {
  knightId: string;
  vfsPath: string;
  notebookUuid: string;
  entryCount: number;
  compressedBytes: number;
  alexandriaSeal: string;
  topTitles: string[];
  updatedAt: string;
}

export interface RapidVfsNavIndex {
  version: '2.0.0-RAPID-VFS';
  worldTreeRootUuid: string;
  generatedAt: string;
  totalKnightsIndexed: number;
  totalEntriesIndexed: number;
  totalBytes: number;
  knights: Record<string, RapidVfsIndexEntry>;
}

export interface MemoryCiCdStageResult {
  stage:
    | '1_LADY_APIS_FORAGE'
    | '2_LADY_ALEXANDRIA_SEAL'
    | '3_LADY_MNEMOSYNE_GRADE_MERGE'
    | '4_MERLIN_VFS_COMPRESS'
    | '5_ANYA_L7_CD_DEPLOY';
  knight: string;
  status: 'passed' | 'quarantined' | 'skipped' | 'failed';
  latencyMs: number;
  metrics: Record<string, number | string | boolean>;
}

export interface MemoryCiCdRunReceipt {
  runId: string;
  trigger: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  status: 'SUCCESS' | 'PARTIAL_QUARANTINE' | 'FAILED';
  alexandriaRootSeal: string;
  compressionRatioPct: number;
  rawBytesProcessed: number;
  compressedBytesEmitted: number;
  relatableMergeCandidates: number;
  vfsIndexPath: string;
  knightsIndexed: number;
  stages: MemoryCiCdStageResult[];
}

export interface MemoryCiCdStatus {
  enabled: boolean;
  isRunning: boolean;
  intervalMs: number;
  totalRuns: number;
  lastRunAt?: string;
  lastRunStatus?: MemoryCiCdRunReceipt['status'];
  lastCompressionRatioPct: number;
  vfsIndexPath: string;
  historyCount: number;
  maxHistory: number;
}

export interface MemoryCiCdOptions {
  intervalMs?: number;
  maxHistory?: number;
  sealSecret?: string;
  onEvent?: (eventType: string, payload: Record<string, unknown>) => void;
  now?: () => number;
}

/**
 * Lady Alexandria Cryptographic Seal (HMAC-SHA256 over canonical payload).
 */
export function computeAlexandriaSeal(payload: string, keyMaterial: string): string {
  return `ALEX-${crypto.createHmac('sha256', keyMaterial).update(payload).digest('hex').slice(0, 24).toUpperCase()}`;
}

/**
 * Merlin Rapid VFS Compression:
 * Collapses whitespace, strips redundant prose filler, and packs into TOON/Symbolect format.
 */
export function compressForRapidVfs(
  knightId: string,
  notebookUuid: string,
  entries: OpenNotebookTissueEntry[],
  timestampIso: string,
): {
  rawBytes: number;
  compressedBytes: number;
  compressionRatioPct: number;
  crystal: { title: string; content: string };
} {
  const rawBytes = Buffer.byteLength(JSON.stringify(entries), 'utf8');
  const crystal = compileMerlinToonCrystal(
    knightId,
    notebookUuid,
    `Rapid VFS Living Memory Hub: ${knightId}`,
    entries,
    timestampIso,
  );
  const compressedBytes = Buffer.byteLength(JSON.stringify(crystal), 'utf8');
  const ratio =
    rawBytes > 0 ? Number((Math.max(0, 1 - compressedBytes / rawBytes) * 100).toFixed(2)) : 0;
  return {
    rawBytes,
    compressedBytes,
    compressionRatioPct: ratio,
    crystal,
  };
}

export class OpenNotebookMemoryCiCd {
  readonly vfsIndexPath: string;
  readonly maxHistory: number;
  readonly intervalMs: number;

  private readonly sealKey: string;
  private readonly onEvent?: (eventType: string, payload: Record<string, unknown>) => void;
  private readonly now: () => number;
  private readonly history: MemoryCiCdRunReceipt[] = [];

  private isRunning = false;
  private totalRuns = 0;
  private lastCompressionRatioPct = 0;
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly cascade: WorldTreeCloudBrainCascade,
    private readonly optimizer: WorldTreeLivingOptimizer,
    options: MemoryCiCdOptions = {},
  ) {
    this.vfsIndexPath = path.join(this.cascade.openNotebookDir, 'vkg_nav_index.json');
    this.maxHistory = options.maxHistory ?? MAX_RUN_HISTORY;
    this.intervalMs = options.intervalMs ?? 0;
    this.sealKey =
      options.sealSecret ?? process.env.CAMELOT_ALEXANDRIA_SEAL_KEY ?? 'camelot-alexandria-vfs-v1';
    this.onEvent = options.onEvent;
    this.now = options.now ?? Date.now;

    if (this.intervalMs > 0) {
      this.timer = setInterval(() => {
        void this.runPipeline({ trigger: 'schedule' });
      }, this.intervalMs);
      this.timer.unref?.();
    }
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  /**
   * Build and atomically write O(1) position-addressed Rapid VFS Navigation Index
   * (`03_VAULT/runtime_state/open_notebook/vkg_nav_index.json`).
   */
  rebuildRapidVfsIndex(): RapidVfsNavIndex {
    const generatedAt = new Date(this.now()).toISOString();
    const knights: Record<string, RapidVfsIndexEntry> = {};
    let totalEntriesIndexed = 0;
    let totalBytes = 0;

    if (fs.existsSync(this.cascade.openNotebookDir)) {
      const files = fs
        .readdirSync(this.cascade.openNotebookDir)
        .filter((f) => f.endsWith('_tissue.json'))
        .sort();

      for (const file of files) {
        const rawKnight = file.replace(/_tissue\.json$/i, '');
        let normalized: string;
        try {
          normalized = normalizeKnightId(rawKnight);
        } catch {
          continue;
        }
        const entries = this.cascade.readKnightTissue(normalized);
        const serialized = JSON.stringify(entries);
        const bytes = Buffer.byteLength(serialized, 'utf8');
        const matched = this.cascade.routeNotebook(normalized, normalized);
        const notebookUuid = matched?.canonical_uuid ?? matched?.id ?? WORLDTREE_ROOT_UUID;
        const seal = computeAlexandriaSeal(
          `${normalized}:${entries.length}:${bytes}`,
          this.sealKey,
        );

        knights[normalized] = {
          knightId: normalized,
          vfsPath: `vfs://worldtree/knights/${normalized.toLowerCase()}/tether.json`,
          notebookUuid,
          entryCount: entries.length,
          compressedBytes: bytes,
          alexandriaSeal: seal,
          topTitles: entries.slice(0, 3).map((e) => e.title),
          updatedAt: entries[0]?.updated_at ?? generatedAt,
        };
        totalEntriesIndexed += entries.length;
        totalBytes += bytes;
      }
    }

    const index: RapidVfsNavIndex = {
      version: '2.0.0-RAPID-VFS',
      worldTreeRootUuid: WORLDTREE_ROOT_UUID,
      generatedAt,
      totalKnightsIndexed: Object.keys(knights).length,
      totalEntriesIndexed,
      totalBytes,
      knights,
    };

    fs.mkdirSync(path.dirname(this.vfsIndexPath), { recursive: true });
    const tmpPath = path.join(
      path.dirname(this.vfsIndexPath),
      `.vkg_nav_${crypto.randomBytes(4).toString('hex')}.tmp`,
    );
    fs.writeFileSync(tmpPath, JSON.stringify(index, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.vfsIndexPath);
    return index;
  }

  readRapidVfsIndex(): RapidVfsNavIndex | null {
    try {
      if (!fs.existsSync(this.vfsIndexPath)) return null;
      return JSON.parse(fs.readFileSync(this.vfsIndexPath, 'utf8')) as RapidVfsNavIndex;
    } catch {
      return null;
    }
  }

  /**
   * Execute the full 5-Stage Continuous Open-Notebook Memory CI/CD Pipeline.
   */
  async runPipeline(req: MemoryCiCdRunRequest = {}): Promise<MemoryCiCdRunReceipt> {
    if (this.isRunning) {
      throw new Error('MEMORY_CICD_BUSY: a continuous memory pipeline run is already in progress');
    }

    this.isRunning = true;
    const startMs = this.now();
    const runId = `cicd_${crypto.randomBytes(5).toString('hex')}`;
    const trigger = req.trigger ?? 'manual';
    const stages: MemoryCiCdStageResult[] = [];
    let quarantinedCount = 0;
    let rawBytesProcessed = 0;
    let compressedBytesEmitted = 0;
    let relatableMergeCandidates = 0;

    try {
      // ── STAGE 1: LADY APIS (Rapid Source Foraging & Intake Shaping) ──
      const s1Start = this.now();
      const rawSources = req.sources ?? [];
      const shapedSources: Array<ForagedSourceInput & { targetKnight: string }> = rawSources.map(
        (src) => {
          const routed = this.cascade.routeNotebook(
            `${src.title} ${src.content.slice(0, 200)}`,
            src.knightId ?? req.knightId,
            src.category,
          );
          const targetKnight = normalizeKnightId(
            src.knightId ?? req.knightId ?? routed?.knight_id ?? 'WORLD_TREE',
          );
          return { ...src, targetKnight };
        },
      );
      stages.push({
        stage: '1_LADY_APIS_FORAGE',
        knight: 'LADY_APIS',
        status: 'passed',
        latencyMs: Math.max(0, this.now() - s1Start),
        metrics: {
          foragedCount: shapedSources.length,
          uniqueTargets: new Set(shapedSources.map((s) => s.targetKnight)).size,
        },
      });

      // ── STAGE 2: LADY ALEXANDRIA (Cryptographic Sealing, Sanitization & Air-Gap) ──
      const s2Start = this.now();
      const sealedSources: Array<
        ForagedSourceInput & { targetKnight: string; seal: string; airGapped: boolean }
      > = [];

      for (const src of shapedSources) {
        const combined = `${src.title}\n${src.content}`;
        const airGapped = isAirGappedPayload(combined);
        const sanitizedContent = src.content.replace(FORGED_RUNE_PATTERN, '[REDACTED_RUNE]');
        const sanitizedTitle = src.title.replace(FORGED_RUNE_PATTERN, '[REDACTED_RUNE]');
        const seal = computeAlexandriaSeal(
          `${src.targetKnight}:${sanitizedTitle}:${sanitizedContent}`,
          this.sealKey,
        );

        if (airGapped) quarantinedCount += 1;
        sealedSources.push({
          ...src,
          title: sanitizedTitle,
          content: sanitizedContent,
          seal,
          airGapped,
        });
      }

      stages.push({
        stage: '2_LADY_ALEXANDRIA_SEAL',
        knight: 'LADY_ALEXANDRIA',
        status: quarantinedCount > 0 ? 'quarantined' : 'passed',
        latencyMs: Math.max(0, this.now() - s2Start),
        metrics: {
          sealedCount: sealedSources.length,
          airGappedQuarantined: quarantinedCount,
        },
      });

      // Persist sealed foraged sources into Tier 3 Open-Notebook VFS
      const touchedKnights = new Set<string>();
      for (const src of sealedSources) {
        await this.cascade.ingest({
          knightId: src.targetKnight,
          title: src.title,
          content: `${src.content}\n\n[ALEXANDRIA_SEAL: ${src.seal}]`,
          artifactType: 'note',
          tags: [...(src.tags ?? []), 'apis_foraged', `seal:${src.seal}`],
          promoteToCloudBrain: Boolean(req.promoteToCloudBrain) && !src.airGapped,
        });
        touchedKnights.add(src.targetKnight);
      }
      if (req.knightId) touchedKnights.add(normalizeKnightId(req.knightId));

      // ── STAGE 3: LADY MNEMOSYNE (5-Tier Grading, 50-Source Clean & Relatable Notebook Merge) ──
      const s3Start = this.now();
      let cleansRun = 0;
      let duplicatesRemoved = 0;
      for (const knight of touchedKnights) {
        const clean = await this.optimizer.optimizeKnightTissue(knight);
        cleansRun += 1;
        duplicatesRemoved += clean.duplicatesRemoved;
      }

      const manifest = this.cascade.loadManifest(true);
      if (manifest) {
        const audit = auditCloudBrainManifest(manifest, {
          cleanThreshold: this.optimizer.cleanThreshold,
          nowMs: this.now(),
        });
        relatableMergeCandidates = audit.likewiseMergeCandidates.length;
        if (
          req.autoReconcileManifest &&
          (relatableMergeCandidates > 0 || audit.rootUuidOverloads.length > 0)
        ) {
          this.optimizer.reconcileManifest(true);
        }
      }

      stages.push({
        stage: '3_LADY_MNEMOSYNE_GRADE_MERGE',
        knight: 'LADY_MNEMOSYNE',
        status: 'passed',
        latencyMs: Math.max(0, this.now() - s3Start),
        metrics: {
          knightsCleaned: cleansRun,
          duplicatesRemoved,
          relatableMergeCandidates,
        },
      });

      // ── STAGE 4: MERLIN OMEGA (High-Density TOON/Symbolect Compression & Rapid VFS Index) ──
      const s4Start = this.now();
      const compressionTargets =
        touchedKnights.size > 0 ? [...touchedKnights] : ['WORLD_TREE', 'SIR_HELIOS'];
      const timestampIso = new Date(this.now()).toISOString();

      for (const knight of compressionTargets) {
        const entries = this.cascade.readKnightTissue(knight);
        if (entries.length === 0) continue;
        const matched = this.cascade.routeNotebook(knight, knight);
        const notebookUuid = matched?.canonical_uuid ?? matched?.id ?? WORLDTREE_ROOT_UUID;
        const analysis = analyzeNorthstarDrift({ knightId: knight, notebook: matched, entries });
        const compressed = compressForRapidVfs(knight, notebookUuid, entries, timestampIso);
        rawBytesProcessed += compressed.rawBytes;
        compressedBytesEmitted += compressed.compressedBytes;

        // Emit compressed Rapid VFS crystal when raw tissue exceeds 4 KiB and not already crystallized
        if (compressed.rawBytes > 4096 && analysis.gradeCounts.S === 0) {
          await this.cascade.ingest({
            knightId: knight,
            title: compressed.crystal.title,
            content: compressed.crystal.content,
            artifactType: 'crystal',
            tags: ['merlin_rapid_vfs', 'memory_cicd'],
            promoteToCloudBrain: Boolean(req.promoteToCloudBrain) && quarantinedCount === 0,
          });
        }
      }

      const navIndex = this.rebuildRapidVfsIndex();
      const compressionRatioPct =
        rawBytesProcessed > 0
          ? Number((Math.max(0, 1 - compressedBytesEmitted / rawBytesProcessed) * 100).toFixed(2))
          : 0;
      this.lastCompressionRatioPct = compressionRatioPct;

      stages.push({
        stage: '4_MERLIN_VFS_COMPRESS',
        knight: 'MERLIN_OMEGA',
        status: 'passed',
        latencyMs: Math.max(0, this.now() - s4Start),
        metrics: {
          rawBytesProcessed,
          compressedBytesEmitted,
          compressionRatioPct,
          knightsIndexed: navIndex.totalKnightsIndexed,
        },
      });

      // ── STAGE 5: ANYA OMEGA L7 GATE (Continuous Deployment & Telemetry Broadcast) ──
      const s5Start = this.now();
      this.cascade.invalidateCache(true);
      const completedAt = new Date(this.now()).toISOString();
      const alexandriaRootSeal = computeAlexandriaSeal(
        `${runId}:${navIndex.totalKnightsIndexed}:${navIndex.totalEntriesIndexed}:${compressionRatioPct}`,
        this.sealKey,
      );

      stages.push({
        stage: '5_ANYA_L7_CD_DEPLOY',
        knight: 'ANYA_OMEGA',
        status: 'passed',
        latencyMs: Math.max(0, this.now() - s5Start),
        metrics: {
          cacheInvalidated: true,
          alexandriaRootSeal,
          pendingHitlProposals: this.optimizer.getStatus().pendingProposals,
        },
      });

      const receipt: MemoryCiCdRunReceipt = {
        runId,
        trigger,
        startedAt: new Date(startMs).toISOString(),
        completedAt,
        durationMs: Math.max(0, this.now() - startMs),
        status: quarantinedCount > 0 ? 'PARTIAL_QUARANTINE' : 'SUCCESS',
        alexandriaRootSeal,
        compressionRatioPct,
        rawBytesProcessed,
        compressedBytesEmitted,
        relatableMergeCandidates,
        vfsIndexPath: this.vfsIndexPath,
        knightsIndexed: navIndex.totalKnightsIndexed,
        stages,
      };

      this.totalRuns += 1;
      this.history.unshift(receipt);
      if (this.history.length > this.maxHistory) {
        this.history.pop();
      }

      this.onEvent?.('WORLDTREE_MEMORY_CICD_PIPELINE', {
        runId: receipt.runId,
        status: receipt.status,
        compressionRatioPct: receipt.compressionRatioPct,
        knightsIndexed: receipt.knightsIndexed,
        alexandriaRootSeal: receipt.alexandriaRootSeal,
      });

      return receipt;
    } finally {
      this.isRunning = false;
    }
  }

  listRuns(limit = 20): MemoryCiCdRunReceipt[] {
    return this.history.slice(0, Math.min(Math.max(limit, 1), this.maxHistory));
  }

  getStatus(): MemoryCiCdStatus {
    return {
      enabled: true,
      isRunning: this.isRunning,
      intervalMs: this.intervalMs,
      totalRuns: this.totalRuns,
      lastRunAt: this.history[0]?.completedAt,
      lastRunStatus: this.history[0]?.status,
      lastCompressionRatioPct: this.lastCompressionRatioPct,
      vfsIndexPath: this.vfsIndexPath,
      historyCount: this.history.length,
      maxHistory: this.maxHistory,
    };
  }
}
