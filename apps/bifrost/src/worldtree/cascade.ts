// SPDX-License-Identifier: MIT
// World Tree CloudBrain 4-Tier Hybrid Memory Cascade for Bifrost Gateway.
// Global Law 3 (bounded L1 LRU <= 256 entries, <= 64 KiB/entry) & SIR_GHOST air-gap compliant.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  type NotebookManifestEntry,
  type NotebookManifestFile,
  type NotebookManifestSummary,
  type OpenNotebookTissueEntry,
  type TierHealthStatus,
  type TierTraceEntry,
  WORLDTREE_ROOT_UUID,
  type WorldTreeCascadeMetrics,
  type WorldTreeCascadeStatus,
  type WorldTreeHit,
  type WorldTreeQueryRequest,
  type WorldTreeQueryResponse,
  type WorldTreeTier,
  type WorldTreeWriteRequest,
  type WorldTreeWriteResponse,
} from './contracts';

const DEFAULT_L1_MAX_ENTRIES = 256;
const DEFAULT_L1_TTL_MS = 300_000;
const DEFAULT_L1_MAX_PAYLOAD_BYTES = 64 * 1024;
const DEFAULT_HTTP_TIMEOUT_MS = 1_500;
const DEFAULT_TOP_K = 5;
const MAX_TOP_K = 20;

const SECRET_PATTERN =
  /\b(secret|api[_-]?key|access[_-]?token|password|passwd|private[_-]?key|bearer\s+[a-z0-9._-]{8,}|ghp_[a-z0-9]{20,}|sk-[a-z0-9]{16,})\b/i;

const KNIGHT_ID_PATTERN = /^[a-z0-9_-]{1,64}$/i;

interface CacheRecord<T> {
  value: T;
  expiresAt: number;
  bytes: number;
}

/**
 * Bounded LRU + TTL cache enforcing Global Law 3 memory ceilings.
 */
export class BoundedLruCache<T> {
  private readonly store = new Map<string, CacheRecord<T>>();

  constructor(
    readonly maxEntries = DEFAULT_L1_MAX_ENTRIES,
    private readonly ttlMs = DEFAULT_L1_TTL_MS,
    private readonly maxPayloadBytes = DEFAULT_L1_MAX_PAYLOAD_BYTES,
    private readonly now: () => number = Date.now,
  ) {}

  get size(): number {
    return this.store.size;
  }

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh LRU recency
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): boolean {
    const bytes = Buffer.byteLength(JSON.stringify(value), 'utf8');
    if (bytes > this.maxPayloadBytes) return false;
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) this.store.delete(oldestKey);
    }
    this.store.set(key, {
      value,
      expiresAt: this.now() + this.ttlMs,
      bytes,
    });
    return true;
  }

  clear(): void {
    this.store.clear();
  }
}

export interface WorldTreeCascadeOptions {
  repoRoot?: string;
  manifestPath?: string;
  openNotebookDir?: string;
  sidecarUrl?: string;
  sidecarToken?: string;
  qdrantUrl?: string;
  qdrantCollection?: string;
  memcastleUrl?: string;
  cloudBrainRelayUrl?: string;
  cloudBrainRelayToken?: string;
  offlineCloudBrain?: boolean;
  l1MaxEntries?: number;
  l1TtlMs?: number;
  httpTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((token) => token.length >= 2);
}

function lexicalScore(queryTokens: string[], haystack: string): number {
  if (queryTokens.length === 0 || !haystack) return 0;
  const lower = haystack.toLowerCase();
  let matched = 0;
  for (const token of queryTokens) {
    if (lower.includes(token)) matched += 1;
  }
  return Number((matched / queryTokens.length).toFixed(4));
}

export function normalizeKnightId(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-z0-9_-]/gi, '_');
  if (!KNIGHT_ID_PATTERN.test(cleaned)) {
    throw new Error('INVALID_KNIGHT_ID: knightId must match /^[a-z0-9_-]{1,64}$/i');
  }
  return cleaned.toUpperCase();
}

export function isAirGappedPayload(
  query: string,
  dataClassification?: WorldTreeQueryRequest['dataClassification'],
): boolean {
  if (dataClassification === 'confidential' || dataClassification === 'restricted') {
    return true;
  }
  return SECRET_PATTERN.test(query);
}

function resolveDefaultRepoRoot(): string {
  // apps/bifrost/src/worldtree -> repo root is 4 levels up
  return path.resolve(__dirname, '..', '..', '..', '..');
}

export class WorldTreeCloudBrainCascade {
  readonly repoRoot: string;
  readonly manifestPath: string;
  readonly openNotebookDir: string;
  readonly sidecarUrl?: string;
  readonly qdrantUrl?: string;
  readonly qdrantCollection: string;
  readonly memcastleUrl?: string;
  readonly cloudBrainRelayUrl?: string;

  private readonly sidecarToken?: string;
  private readonly cloudBrainRelayToken?: string;
  private readonly offlineCloudBrain: boolean;
  private readonly httpTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly l1Cache: BoundedLruCache<WorldTreeHit[]>;

  private cachedManifest: NotebookManifestFile | null = null;
  private cachedManifestMtimeMs = -1;

  private totalQueries = 0;
  private airGappedBlocks = 0;
  private readonly hitsByTier: Record<WorldTreeTier, number> = {
    tier1_flash: 0,
    tier2_vector: 0,
    tier3_vfs: 0,
    tier4_cloudbrain: 0,
    miss: 0,
  };

  constructor(options: WorldTreeCascadeOptions = {}) {
    this.repoRoot = options.repoRoot ?? resolveDefaultRepoRoot();
    this.manifestPath =
      options.manifestPath ??
      path.join(this.repoRoot, '01_KERNEL', 'memory', 'NOTEBOOK_MANIFEST.json');
    this.openNotebookDir =
      options.openNotebookDir ??
      path.join(this.repoRoot, '03_VAULT', 'runtime_state', 'open_notebook');
    this.sidecarUrl = options.sidecarUrl?.replace(/\/+$/, '') || undefined;
    this.sidecarToken = options.sidecarToken;
    this.qdrantUrl = options.qdrantUrl?.replace(/\/+$/, '') || undefined;
    this.qdrantCollection = options.qdrantCollection ?? 'camelot_worldtree';
    this.memcastleUrl = options.memcastleUrl?.replace(/\/+$/, '') || undefined;
    this.cloudBrainRelayUrl = options.cloudBrainRelayUrl?.replace(/\/+$/, '') || undefined;
    this.cloudBrainRelayToken = options.cloudBrainRelayToken;
    this.offlineCloudBrain = options.offlineCloudBrain ?? false;
    this.httpTimeoutMs = options.httpTimeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.now = options.now ?? Date.now;
    this.l1Cache = new BoundedLruCache<WorldTreeHit[]>(
      options.l1MaxEntries ?? DEFAULT_L1_MAX_ENTRIES,
      options.l1TtlMs ?? DEFAULT_L1_TTL_MS,
      DEFAULT_L1_MAX_PAYLOAD_BYTES,
      this.now,
    );
  }

  /** Load or hot-reload NOTEBOOK_MANIFEST.json keyed by mtimeMs. */
  loadManifest(force = false): NotebookManifestFile | null {
    try {
      const stat = fs.statSync(this.manifestPath);
      if (!force && this.cachedManifest && stat.mtimeMs === this.cachedManifestMtimeMs) {
        return this.cachedManifest;
      }
      const raw = fs.readFileSync(this.manifestPath, 'utf8');
      const parsed = JSON.parse(raw) as NotebookManifestFile;
      this.cachedManifest = parsed;
      this.cachedManifestMtimeMs = stat.mtimeMs;
      return parsed;
    } catch {
      return null;
    }
  }

  getManifestSummary(): NotebookManifestSummary {
    const manifest = this.loadManifest();
    if (!manifest) {
      return {
        loaded: false,
        version: 'unavailable',
        totalNotebooks: 0,
        activeSovereignKnights: 0,
        worldTreeRootUuid: WORLDTREE_ROOT_UUID,
        categories: [],
        manifestPath: this.manifestPath,
      };
    }
    const entries = Object.values(manifest.notebooks ?? {});
    const activeKnights = entries.filter(
      (n) => n.is_sovereign_workspace || n.status === 'ACTIVE_SOVEREIGN_HUB',
    ).length;
    return {
      loaded: true,
      version: manifest.version ?? '2.0.0-SINGULARITY',
      totalNotebooks: manifest.total_notebooks ?? entries.length,
      activeSovereignKnights: activeKnights,
      worldTreeRootUuid: manifest.worldtree_root_uuid ?? WORLDTREE_ROOT_UUID,
      categories: manifest.categories ?? [],
      manifestPath: this.manifestPath,
    };
  }

  /** Route a query or knightId to the highest-affinity NotebookLM CloudBrain node. */
  routeNotebook(
    query: string,
    knightId?: string,
    category?: string,
  ): NotebookManifestEntry | undefined {
    const manifest = this.loadManifest();
    if (!manifest?.notebooks) return undefined;
    const entries = Object.values(manifest.notebooks);
    const normalizedKnight = knightId ? knightId.trim().toUpperCase() : undefined;

    if (normalizedKnight) {
      const exact = entries.find(
        (entry) =>
          entry.knight_id?.toUpperCase() === normalizedKnight &&
          (entry.is_sovereign_workspace || entry.status === 'ACTIVE_SOVEREIGN_HUB'),
      );
      if (exact) return exact;
      const fallback = entries.find((entry) => entry.knight_id?.toUpperCase() === normalizedKnight);
      if (fallback) return fallback;
    }

    const queryTokens = tokenize(query);
    let best: NotebookManifestEntry | undefined;
    let bestScore = 0;

    for (const entry of entries) {
      if (category && entry.category.toUpperCase() !== category.toUpperCase()) continue;
      const corpus = [
        entry.title,
        entry.category,
        entry.knight_id ?? '',
        entry.hub_role ?? '',
        ...(entry.domain_tags ?? []),
      ].join(' ');
      let score = lexicalScore(queryTokens, corpus);
      if (entry.is_sovereign_workspace) score += 0.05;
      if (score > bestScore) {
        bestScore = score;
        best = entry;
      }
    }

    return bestScore > 0 ? best : undefined;
  }

  listManifestNotebooks(filters?: {
    category?: string;
    knightId?: string;
    query?: string;
    limit?: number;
  }): NotebookManifestEntry[] {
    const manifest = this.loadManifest();
    if (!manifest?.notebooks) return [];
    const limit = Math.min(Math.max(filters?.limit ?? 25, 1), 100);
    let entries = Object.values(manifest.notebooks);

    if (filters?.category) {
      const targetCat = filters.category.toUpperCase();
      entries = entries.filter((e) => e.category.toUpperCase() === targetCat);
    }
    if (filters?.knightId) {
      const targetKnight = filters.knightId.toUpperCase();
      entries = entries.filter((e) => e.knight_id?.toUpperCase() === targetKnight);
    }
    if (filters?.query) {
      const tokens = tokenize(filters.query);
      entries = entries
        .map((entry) => ({
          entry,
          score: lexicalScore(
            tokens,
            [entry.title, entry.knight_id ?? '', ...(entry.domain_tags ?? [])].join(' '),
          ),
        }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((item) => item.entry);
    }

    return entries.slice(0, limit);
  }

  /** Safe path resolution inside openNotebookDir (prevents path traversal). */
  private resolveTissuePath(knightId: string): { normalizedKnight: string; filePath: string } {
    const normalizedKnight = normalizeKnightId(knightId);
    const filename = `${normalizedKnight.toLowerCase()}_tissue.json`;
    const resolvedDir = path.resolve(this.openNotebookDir);
    const resolvedFile = path.resolve(resolvedDir, filename);
    if (!resolvedFile.startsWith(resolvedDir + path.sep) && resolvedFile !== resolvedDir) {
      throw new Error('VFS_PATH_TRAVERSAL_BLOCKED');
    }
    return { normalizedKnight, filePath: resolvedFile };
  }

  readKnightTissue(knightId: string): OpenNotebookTissueEntry[] {
    const { filePath } = this.resolveTissuePath(knightId);
    try {
      if (!fs.existsSync(filePath)) return [];
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (item): item is OpenNotebookTissueEntry =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as OpenNotebookTissueEntry).content === 'string',
        );
      }
      if (
        parsed &&
        typeof parsed === 'object' &&
        typeof (parsed as OpenNotebookTissueEntry).content === 'string'
      ) {
        return [parsed as OpenNotebookTissueEntry];
      }
      return [];
    } catch {
      return [];
    }
  }

  private buildCacheKey(req: WorldTreeQueryRequest): string {
    const normalized = JSON.stringify({
      q: req.query.trim().toLowerCase(),
      k: req.knightId?.trim().toUpperCase() ?? '',
      c: req.category?.trim().toUpperCase() ?? '',
      t: req.tenantId ?? 'sovereign-root',
      topK: req.topK ?? DEFAULT_TOP_K,
    });
    return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 24);
  }

  private async fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.httpTimeoutMs);
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  private async queryTier1Sidecar(
    knightId: string | undefined,
    queryTokens: string[],
    topK: number,
  ): Promise<WorldTreeHit[]> {
    if (!this.sidecarUrl || !knightId) return [];
    const normalized = normalizeKnightId(knightId).toLowerCase();
    const headers: Record<string, string> = { accept: 'application/json' };
    if (this.sidecarToken) headers.authorization = `Bearer ${this.sidecarToken}`;
    const response = await this.fetchWithTimeout(
      `${this.sidecarUrl}/v1/vfs/knight/${encodeURIComponent(normalized)}`,
      { headers },
    );
    if (!response.ok) return [];
    const body = (await response.json()) as Record<string, unknown>;
    const rawContent =
      typeof body.content === 'string'
        ? body.content
        : typeof body.toon === 'string'
          ? body.toon
          : JSON.stringify(body);
    const score = lexicalScore(queryTokens, rawContent);
    if (score <= 0) return [];
    return [
      {
        tier: 'tier1_flash' as const,
        source: `bifrost_go_sidecar:${normalized}`,
        score,
        title:
          typeof body.title === 'string'
            ? body.title
            : `Sidecar Tissue: ${normalized.toUpperCase()}`,
        content: rawContent.slice(0, 2000),
        knightId: normalized.toUpperCase(),
        vfsPath: `vfs://worldtree/knights/${normalized}/tether.json`,
      },
    ].slice(0, topK);
  }

  private async queryTier2Vector(
    query: string,
    knightId: string | undefined,
    topK: number,
  ): Promise<WorldTreeHit[]> {
    const hits: WorldTreeHit[] = [];

    if (this.memcastleUrl) {
      const response = await this.fetchWithTimeout(`${this.memcastleUrl}/search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query, knight_id: knightId, top_k: topK }),
      });
      if (response.ok) {
        const data = (await response.json()) as {
          results?: Array<{ content?: string; score?: number; title?: string; knight_id?: string }>;
        };
        for (const item of data.results ?? []) {
          if (!item.content) continue;
          hits.push({
            tier: 'tier2_vector',
            source: 'memcastle_knn',
            score: typeof item.score === 'number' ? item.score : 0.75,
            title: item.title,
            content: item.content,
            knightId: item.knight_id ?? knightId,
          });
        }
      }
    }

    if (hits.length === 0 && this.qdrantUrl) {
      const filter = knightId
        ? { must: [{ key: 'knight_id', match: { value: normalizeKnightId(knightId) } }] }
        : undefined;
      const response = await this.fetchWithTimeout(
        `${this.qdrantUrl}/collections/${encodeURIComponent(this.qdrantCollection)}/points/scroll`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ limit: Math.max(topK * 3, 15), with_payload: true, filter }),
        },
      );
      if (response.ok) {
        const data = (await response.json()) as {
          result?: { points?: Array<{ id?: string | number; payload?: Record<string, unknown> }> };
        };
        const tokens = tokenize(query);
        for (const pt of data.result?.points ?? []) {
          const payload = pt.payload ?? {};
          const text = String(payload.content ?? payload.text ?? payload.summary ?? '');
          if (!text) continue;
          const score = lexicalScore(tokens, `${String(payload.title ?? '')} ${text}`);
          if (score > 0) {
            hits.push({
              tier: 'tier2_vector',
              source: `qdrant:${this.qdrantCollection}`,
              score,
              title: typeof payload.title === 'string' ? payload.title : undefined,
              content: text.slice(0, 2000),
              knightId: typeof payload.knight_id === 'string' ? payload.knight_id : knightId,
              metadata: { pointId: pt.id },
            });
          }
        }
      }
    }

    return hits.sort((a, b) => b.score - a.score).slice(0, topK);
  }

  private queryTier3Vfs(
    query: string,
    knightId: string | undefined,
    matchedNotebook: NotebookManifestEntry | undefined,
    topK: number,
  ): WorldTreeHit[] {
    const tokens = tokenize(query);
    const hits: WorldTreeHit[] = [];

    const candidateKnights = new Set<string>();
    if (knightId) candidateKnights.add(normalizeKnightId(knightId));
    if (matchedNotebook?.knight_id) {
      try {
        candidateKnights.add(normalizeKnightId(matchedNotebook.knight_id));
      } catch {
        // Ignore non-standard manifest knight IDs
      }
    }

    if (candidateKnights.size === 0 && fs.existsSync(this.openNotebookDir)) {
      try {
        const files = fs
          .readdirSync(this.openNotebookDir)
          .filter((name) => name.endsWith('_tissue.json'))
          .slice(0, 24);
        for (const file of files) {
          candidateKnights.add(file.replace(/_tissue\.json$/i, '').toUpperCase());
        }
      } catch {
        // Ignore unreadable dir
      }
    }

    for (const candidate of candidateKnights) {
      const entries = this.readKnightTissue(candidate);
      for (const entry of entries) {
        const corpus = `${entry.title ?? ''} ${entry.content ?? ''} ${(entry.tags ?? []).join(' ')}`;
        const score = lexicalScore(tokens, corpus);
        if (score > 0) {
          hits.push({
            tier: 'tier3_vfs',
            source: `open_notebook:${candidate.toLowerCase()}_tissue.json`,
            score,
            title: entry.title,
            content: entry.content.slice(0, 2000),
            knightId: candidate,
            notebookUuid: matchedNotebook?.canonical_uuid ?? matchedNotebook?.id,
            vfsPath:
              entry.vfs_path ?? `vfs://worldtree/knights/${candidate.toLowerCase()}/tether.json`,
            metadata: entry.updated_at ? { updatedAt: entry.updated_at } : undefined,
          });
        }
      }
    }

    return hits.sort((a, b) => b.score - a.score).slice(0, topK);
  }

  private async queryTier4CloudBrain(
    query: string,
    matchedNotebook: NotebookManifestEntry | undefined,
    topK: number,
  ): Promise<WorldTreeHit[]> {
    const targetUuid =
      matchedNotebook?.canonical_uuid ?? matchedNotebook?.id ?? WORLDTREE_ROOT_UUID;
    if (!this.cloudBrainRelayUrl) return [];

    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.cloudBrainRelayToken) {
      headers.authorization = `Bearer ${this.cloudBrainRelayToken}`;
    }

    const response = await this.fetchWithTimeout(`${this.cloudBrainRelayUrl}/query`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        query,
        notebook_uuid: targetUuid,
        worldtree_root_uuid: WORLDTREE_ROOT_UUID,
        top_k: topK,
      }),
    });

    if (!response.ok) return [];
    const data = (await response.json()) as {
      answer?: string;
      content?: string;
      hits?: Array<{ content: string; title?: string; score?: number }>;
    };

    if (Array.isArray(data.hits) && data.hits.length > 0) {
      return data.hits.slice(0, topK).map((h) => ({
        tier: 'tier4_cloudbrain' as const,
        source: `notebooklm:${targetUuid}`,
        score: typeof h.score === 'number' ? h.score : 0.9,
        title: h.title ?? matchedNotebook?.title,
        content: h.content,
        knightId: matchedNotebook?.knight_id,
        notebookUuid: targetUuid,
      }));
    }

    const answer = data.answer ?? data.content;
    if (!answer) return [];
    return [
      {
        tier: 'tier4_cloudbrain',
        source: `notebooklm:${targetUuid}`,
        score: 0.95,
        title: matchedNotebook?.title ?? 'WorldTree Root CloudBrain',
        content: answer,
        knightId: matchedNotebook?.knight_id,
        notebookUuid: targetUuid,
      },
    ];
  }

  /** Execute the full 4-Tier World Tree CloudBrain Cascade. */
  async query(req: WorldTreeQueryRequest): Promise<WorldTreeQueryResponse> {
    const startMs = this.now();
    this.totalQueries += 1;

    const topK = Math.min(Math.max(req.topK ?? DEFAULT_TOP_K, 1), MAX_TOP_K);
    const maxTier = req.maxTier ?? 4;
    const airGapped = isAirGappedPayload(req.query, req.dataClassification);
    const effectiveMaxTier = airGapped ? Math.min(maxTier, 3) : maxTier;
    const matchedNotebook = this.routeNotebook(req.query, req.knightId, req.category);
    const cacheKey = this.buildCacheKey({ ...req, topK });
    const tierTrace: TierTraceEntry[] = [];
    const queryId = `wt_${crypto.randomBytes(6).toString('hex')}`;

    const finalize = (
      resolvedTier: WorldTreeTier,
      hits: WorldTreeHit[],
      cacheHit: boolean,
    ): WorldTreeQueryResponse => {
      this.hitsByTier[resolvedTier] += 1;
      const tokenSavingsEstimate =
        resolvedTier === 'tier1_flash'
          ? 2400
          : resolvedTier === 'tier2_vector'
            ? 1800
            : resolvedTier === 'tier3_vfs'
              ? 1400
              : 0;
      return {
        queryId,
        query: req.query,
        resolvedTier,
        cacheHit,
        airGapped,
        latencyMs: Math.max(0, this.now() - startMs),
        tokenSavingsEstimate,
        worldTreeRootUuid: WORLDTREE_ROOT_UUID,
        matchedNotebook,
        hits,
        tierTrace,
      };
    };

    // ── Tier 1: Flash Hot Cache (L1 LRU + optional Go Bifrost Sidecar) ──
    const t1Start = this.now();
    if (!req.bypassCache) {
      const cached = this.l1Cache.get(cacheKey);
      if (cached && cached.length > 0) {
        tierTrace.push({
          tier: 'tier1_flash',
          status: 'hit',
          latencyMs: Math.max(0, this.now() - t1Start),
          detail: 'l1_lru_hit',
        });
        return finalize('tier1_flash', cached, true);
      }
    }

    try {
      const sidecarHits = await this.queryTier1Sidecar(req.knightId, tokenize(req.query), topK);
      if (sidecarHits.length > 0) {
        this.l1Cache.set(cacheKey, sidecarHits);
        tierTrace.push({
          tier: 'tier1_flash',
          status: 'hit',
          latencyMs: Math.max(0, this.now() - t1Start),
          detail: 'go_sidecar_hit',
        });
        return finalize('tier1_flash', sidecarHits, false);
      }
      tierTrace.push({
        tier: 'tier1_flash',
        status: 'miss',
        latencyMs: Math.max(0, this.now() - t1Start),
      });
    } catch (err) {
      tierTrace.push({
        tier: 'tier1_flash',
        status: 'error',
        latencyMs: Math.max(0, this.now() - t1Start),
        detail: err instanceof Error ? err.message : 'sidecar_error',
      });
    }

    if (effectiveMaxTier < 2) return finalize('miss', [], false);

    // ── Tier 2: Vector Semantic Memory (MemCastle / Qdrant) ──
    const t2Start = this.now();
    if (!this.memcastleUrl && !this.qdrantUrl) {
      tierTrace.push({
        tier: 'tier2_vector',
        status: 'skipped',
        latencyMs: 0,
        detail: 'unconfigured',
      });
    } else {
      try {
        const vectorHits = await this.queryTier2Vector(req.query, req.knightId, topK);
        if (vectorHits.length > 0) {
          this.l1Cache.set(cacheKey, vectorHits);
          tierTrace.push({
            tier: 'tier2_vector',
            status: 'hit',
            latencyMs: Math.max(0, this.now() - t2Start),
          });
          return finalize('tier2_vector', vectorHits, false);
        }
        tierTrace.push({
          tier: 'tier2_vector',
          status: 'miss',
          latencyMs: Math.max(0, this.now() - t2Start),
        });
      } catch (err) {
        tierTrace.push({
          tier: 'tier2_vector',
          status: 'error',
          latencyMs: Math.max(0, this.now() - t2Start),
          detail: err instanceof Error ? err.message : 'vector_error',
        });
      }
    }

    if (effectiveMaxTier < 3) return finalize('miss', [], false);

    // ── Tier 3: Local Living Tissue (Open-Notebook VFS + Manifest) ──
    const t3Start = this.now();
    const vfsHits = this.queryTier3Vfs(req.query, req.knightId, matchedNotebook, topK);
    const wantsHybridTier4 = Boolean(req.forceTier4) || req.queryMode === 'hybrid';
    if (vfsHits.length > 0 && !wantsHybridTier4) {
      this.l1Cache.set(cacheKey, vfsHits);
      tierTrace.push({
        tier: 'tier3_vfs',
        status: 'hit',
        latencyMs: Math.max(0, this.now() - t3Start),
      });
      return finalize('tier3_vfs', vfsHits, false);
    }
    tierTrace.push({
      tier: 'tier3_vfs',
      status: vfsHits.length > 0 ? 'hit' : 'miss',
      latencyMs: Math.max(0, this.now() - t3Start),
      detail: vfsHits.length > 0 && wantsHybridTier4 ? 'hybrid_escalating_to_tier4' : undefined,
    });

    // ── Tier 4: Sovereign NotebookLM CloudBrain (SIR_GHOST Air-Gap Protected) ──
    if (airGapped && maxTier >= 4) {
      this.airGappedBlocks += 1;
      tierTrace.push({
        tier: 'tier4_cloudbrain',
        status: 'blocked',
        latencyMs: 0,
        detail: 'SIR_GHOST_AIRGAP: confidential/secret payload blocked from cloud egress',
      });
      return vfsHits.length > 0
        ? finalize('tier3_vfs', vfsHits, false)
        : finalize('miss', [], false);
    }

    if (effectiveMaxTier < 4 || this.offlineCloudBrain) {
      tierTrace.push({
        tier: 'tier4_cloudbrain',
        status: 'skipped',
        latencyMs: 0,
        detail: this.offlineCloudBrain ? 'offline_disabled' : 'max_tier_capped',
      });
      return vfsHits.length > 0
        ? finalize('tier3_vfs', vfsHits, false)
        : finalize('miss', [], false);
    }

    const t4Start = this.now();
    if (!this.cloudBrainRelayUrl) {
      tierTrace.push({
        tier: 'tier4_cloudbrain',
        status: 'skipped',
        latencyMs: 0,
        detail: 'relay_unconfigured',
      });
      return vfsHits.length > 0
        ? finalize('tier3_vfs', vfsHits, false)
        : finalize('miss', [], false);
    }

    try {
      const cloudHits = await this.queryTier4CloudBrain(req.query, matchedNotebook, topK);
      if (cloudHits.length > 0) {
        const merged = wantsHybridTier4 ? [...cloudHits, ...vfsHits].slice(0, topK) : cloudHits;
        this.l1Cache.set(cacheKey, merged);
        tierTrace.push({
          tier: 'tier4_cloudbrain',
          status: 'hit',
          latencyMs: Math.max(0, this.now() - t4Start),
          detail: wantsHybridTier4 ? 'hybrid_tier3_plus_tier4' : undefined,
        });
        return finalize('tier4_cloudbrain', merged, false);
      }
      tierTrace.push({
        tier: 'tier4_cloudbrain',
        status: 'miss',
        latencyMs: Math.max(0, this.now() - t4Start),
      });
    } catch (err) {
      tierTrace.push({
        tier: 'tier4_cloudbrain',
        status: 'error',
        latencyMs: Math.max(0, this.now() - t4Start),
        detail: err instanceof Error ? err.message : 'cloudbrain_relay_error',
      });
    }

    return vfsHits.length > 0 ? finalize('tier3_vfs', vfsHits, false) : finalize('miss', [], false);
  }

  /**
   * Atomically persist a note/crystal to Tier 3 Open-Notebook VFS,
   * invalidate Tier 1 L1 cache, and optionally trigger Go Sidecar reload / Tier 4 relay.
   */
  async ingest(req: WorldTreeWriteRequest): Promise<WorldTreeWriteResponse> {
    const { normalizedKnight, filePath } = this.resolveTissuePath(req.knightId);
    const timestamp = new Date(this.now()).toISOString();
    const vfsPath = `vfs://worldtree/knights/${normalizedKnight.toLowerCase()}/tether.json`;
    const matchedNotebook = this.routeNotebook(req.title, normalizedKnight);
    const notebookUuid =
      matchedNotebook?.canonical_uuid ?? matchedNotebook?.id ?? WORLDTREE_ROOT_UUID;

    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const existing = this.readKnightTissue(normalizedKnight);
    const newEntry: OpenNotebookTissueEntry = {
      knight_id: normalizedKnight,
      worldtree_home: WORLDTREE_ROOT_UUID,
      artifact_type: req.artifactType ?? 'note',
      title: req.title,
      content: req.content,
      vfs_path: vfsPath,
      mempalace_wing: `WING_WORLDTREE_${normalizedKnight}`,
      open_viking_tether: `open_viking://worldtree/${normalizedKnight.toLowerCase()}`,
      updated_at: timestamp,
      tags: req.tags,
    };

    const updated = [newEntry, ...existing];
    const tmpPath = path.join(
      path.dirname(filePath),
      `.${normalizedKnight.toLowerCase()}_${crypto.randomBytes(4).toString('hex')}.tmp`,
    );
    fs.writeFileSync(tmpPath, JSON.stringify(updated, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);

    const tiersUpdated: WorldTreeTier[] = ['tier3_vfs'];
    this.l1Cache.clear();
    tiersUpdated.push('tier1_flash');

    if (this.sidecarUrl) {
      try {
        const headers: Record<string, string> = {};
        if (this.sidecarToken) headers.authorization = `Bearer ${this.sidecarToken}`;
        await this.fetchWithTimeout(`${this.sidecarUrl}/v1/vfs/reload`, {
          method: 'POST',
          headers,
        });
      } catch {
        // Non-fatal: sidecar may be offline
      }
    }

    if (
      req.promoteToCloudBrain &&
      this.cloudBrainRelayUrl &&
      !this.offlineCloudBrain &&
      !isAirGappedPayload(`${req.title} ${req.content}`)
    ) {
      try {
        const headers: Record<string, string> = { 'content-type': 'application/json' };
        if (this.cloudBrainRelayToken) {
          headers.authorization = `Bearer ${this.cloudBrainRelayToken}`;
        }
        const res = await this.fetchWithTimeout(`${this.cloudBrainRelayUrl}/note`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            knight_id: normalizedKnight,
            notebook_uuid: notebookUuid,
            title: req.title,
            content: req.content,
          }),
        });
        if (res.ok) tiersUpdated.push('tier4_cloudbrain');
      } catch {
        // Non-fatal: Tier 3 local VFS already persisted
      }
    }

    return {
      ok: true,
      knightId: normalizedKnight,
      vfsPath,
      cacheInvalidated: true,
      tiersUpdated,
      notebookUuid,
      timestamp,
    };
  }

  invalidateCache(reloadManifest = false): { cleared: boolean; manifestReloaded: boolean } {
    this.l1Cache.clear();
    const manifestReloaded = reloadManifest ? this.loadManifest(true) !== null : false;
    return { cleared: true, manifestReloaded };
  }

  getMetrics(): WorldTreeCascadeMetrics {
    const localHits =
      this.hitsByTier.tier1_flash + this.hitsByTier.tier2_vector + this.hitsByTier.tier3_vfs;
    const tokenReductionPct =
      this.totalQueries > 0 ? Number(((localHits / this.totalQueries) * 100).toFixed(2)) : 0;
    return {
      totalQueries: this.totalQueries,
      hitsByTier: { ...this.hitsByTier },
      tokenReductionPct,
      l1CacheEntries: this.l1Cache.size,
      l1MaxEntries: this.l1Cache.maxEntries,
      airGappedBlocks: this.airGappedBlocks,
    };
  }

  private probeTier4Mode(): {
    status: TierHealthStatus;
    mode: 'RELAY_CONFIGURED' | 'AUTH_PRESENT_UNVERIFIED' | 'OFFLINE_DISABLED' | 'UNCONFIGURED';
  } {
    if (this.offlineCloudBrain) {
      return { status: 'offline', mode: 'OFFLINE_DISABLED' };
    }
    if (this.cloudBrainRelayUrl) {
      return { status: 'online', mode: 'RELAY_CONFIGURED' };
    }
    if (process.env.NOTEBOOKLM_AUTH_JSON) {
      return { status: 'degraded', mode: 'AUTH_PRESENT_UNVERIFIED' };
    }
    const home = os.homedir();
    const candidates = [
      path.join(home, '.notebooklm', 'profiles', 'default', 'storage_state.json'),
      path.join(home, '.notebooklm', 'storage_state.json'),
    ];
    if (candidates.some((p) => fs.existsSync(p))) {
      return { status: 'degraded', mode: 'AUTH_PRESENT_UNVERIFIED' };
    }
    return { status: 'unconfigured', mode: 'UNCONFIGURED' };
  }

  getStatus(): WorldTreeCascadeStatus {
    const manifest = this.getManifestSummary();
    const tier3Online = fs.existsSync(this.openNotebookDir);
    const tier4 = this.probeTier4Mode();

    return {
      worldTreeRootUuid: manifest.worldTreeRootUuid,
      tiers: {
        tier1_flash: {
          status: 'online',
          sidecarUrl: this.sidecarUrl,
          l1Entries: this.l1Cache.size,
        },
        tier2_vector: {
          status: this.qdrantUrl || this.memcastleUrl ? 'online' : 'unconfigured',
          qdrantUrl: this.qdrantUrl,
          memcastleUrl: this.memcastleUrl,
        },
        tier3_vfs: {
          status: tier3Online ? 'online' : 'degraded',
          openNotebookDir: this.openNotebookDir,
          manifestLoaded: manifest.loaded,
        },
        tier4_cloudbrain: {
          status: tier4.status,
          mode: tier4.mode,
          relayConfigured: Boolean(this.cloudBrainRelayUrl),
        },
      },
      manifest,
      metrics: this.getMetrics(),
    };
  }
}

export function createEnvironmentWorldTreeCascade(): WorldTreeCloudBrainCascade {
  return new WorldTreeCloudBrainCascade({
    sidecarUrl: process.env.BIFROST_SIDECAR_URL || undefined,
    sidecarToken: process.env.BIFROST_SIDECAR_TOKEN || undefined,
    qdrantUrl: process.env.QDRANT_URL || undefined,
    qdrantCollection: process.env.QDRANT_COLLECTION || 'camelot_worldtree',
    memcastleUrl: process.env.MEMCASTLE_URL || undefined,
    cloudBrainRelayUrl:
      process.env.CLOUDBRAIN_RELAY_URL || process.env.NOTEBOOKLM_RELAY_URL || undefined,
    cloudBrainRelayToken:
      process.env.CLOUDBRAIN_RELAY_TOKEN || process.env.NOTEBOOKLM_RELAY_TOKEN || undefined,
    offlineCloudBrain: process.env.CAMELOT_OFFLINE_CLOUDBRAIN === '1',
  });
}
