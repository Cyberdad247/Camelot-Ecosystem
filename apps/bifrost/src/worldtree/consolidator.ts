// SPDX-License-Identifier: MIT
// CloudBrain-Wide Likewise Notebook Consolidator & Root UUID Overload Auditor.

import crypto from 'node:crypto';
import {
  type CloudBrainAuditSummary,
  DEFAULT_CLEAN_SOURCE_THRESHOLD,
  DEFAULT_LIKEWISE_JACCARD_THRESHOLD,
  DEFAULT_MITOSIS_WARNING_THRESHOLD,
  type LikewiseMergeCandidate,
  NOTEBOOKLM_PRO_SOURCE_CAP,
  type NotebookManifestEntry,
  type NotebookManifestFile,
  type RootUuidOverloadEntry,
  WORLDTREE_ROOT_UUID,
} from './contracts';

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'sovereign',
  'workspace',
  'camelot',
  'notebook',
  'hub',
  'knight',
  'system',
  'systems',
  'round',
  'table',
]);

function normalizeTitleTokens(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union > 0 ? Number((intersection / union).toFixed(4)) : 0;
}

function entryFeatureSet(entry: NotebookManifestEntry): Set<string> {
  const tokens = new Set<string>(normalizeTitleTokens(entry.title));
  for (const tag of entry.domain_tags ?? []) {
    const cleaned = tag.toLowerCase().trim();
    if (cleaned.length >= 3 && !STOP_WORDS.has(cleaned)) {
      tokens.add(cleaned);
    }
  }
  return tokens;
}

function sourceCount(entry: NotebookManifestEntry): number {
  return typeof entry.sources_live === 'number' && entry.sources_live >= 0 ? entry.sources_live : 0;
}

/**
 * Scan all notebooks in NOTEBOOK_MANIFEST.json to identify likewise/overlapping
 * sister notebooks that can be merged into a canonical master hub without
 * exceeding NotebookLM Pro's 300-source ceiling (safe merge ceiling: 250).
 */
export function findLikewiseMergeCandidates(
  manifest: NotebookManifestFile,
  options?: {
    jaccardThreshold?: number;
    maxCombinedSources?: number;
    maxCandidates?: number;
  },
): LikewiseMergeCandidate[] {
  const jaccardThreshold = options?.jaccardThreshold ?? DEFAULT_LIKEWISE_JACCARD_THRESHOLD;
  const maxCombinedSources = options?.maxCombinedSources ?? 250;
  const maxCandidates = options?.maxCandidates ?? 64;

  const entries = Object.values(manifest.notebooks ?? {}).filter(
    (entry) => entry.status !== 'ABSORBED' && entry.status !== 'ARCHIVED_EMPTY',
  );
  const byCategory = new Map<string, NotebookManifestEntry[]>();

  for (const entry of entries) {
    const cat = (entry.category || 'UNCATEGORIZED').toUpperCase();
    const list = byCategory.get(cat) ?? [];
    list.push(entry);
    byCategory.set(cat, list);
  }

  const claimed = new Set<string>();
  const candidates: LikewiseMergeCandidate[] = [];

  for (const [category, group] of byCategory.entries()) {
    // Prioritize sovereign workspaces / master hubs with highest source counts as merge targets
    const sorted = [...group].sort((a, b) => {
      const aMaster = a.is_sovereign_workspace ? 1 : 0;
      const bMaster = b.is_sovereign_workspace ? 1 : 0;
      if (aMaster !== bMaster) return bMaster - aMaster;
      return sourceCount(b) - sourceCount(a);
    });

    const featureCache = new Map<string, Set<string>>();
    for (const item of sorted) {
      featureCache.set(item.id, entryFeatureSet(item));
    }

    for (let i = 0; i < sorted.length; i += 1) {
      const master = sorted[i];
      if (claimed.has(master.id)) continue;

      const masterFeatures = featureCache.get(master.id) ?? new Set<string>();
      let combinedSources = sourceCount(master);
      const sisters: NotebookManifestEntry[] = [];
      let bestSim = 0;

      for (let j = i + 1; j < sorted.length; j += 1) {
        const sister = sorted[j];
        if (claimed.has(sister.id)) continue;
        if (sister.id === WORLDTREE_ROOT_UUID) continue;

        const sisterSources = sourceCount(sister);
        if (combinedSources + sisterSources > maxCombinedSources) continue;

        const sameKnight =
          Boolean(master.knight_id) &&
          Boolean(sister.knight_id) &&
          master.knight_id?.toUpperCase() === sister.knight_id?.toUpperCase();
        const sameNormalizedTitle =
          normalizeTitleTokens(master.title).join(' ') ===
            normalizeTitleTokens(sister.title).join(' ') &&
          normalizeTitleTokens(master.title).length > 0;
        const sim = jaccardSimilarity(masterFeatures, featureCache.get(sister.id) ?? new Set());

        if (sameKnight || sameNormalizedTitle || sim >= jaccardThreshold) {
          sisters.push(sister);
          claimed.add(sister.id);
          combinedSources += sisterSources;
          bestSim = Math.max(bestSim, sameKnight || sameNormalizedTitle ? 1 : sim);
        }
      }

      if (sisters.length > 0) {
        claimed.add(master.id);
        const candidateId = `merge_${crypto
          .createHash('sha256')
          .update(`${master.id}:${sisters.map((s) => s.id).join(',')}`)
          .digest('hex')
          .slice(0, 12)}`;
        candidates.push({
          candidateId,
          masterUuid: master.canonical_uuid ?? master.id,
          masterTitle: master.title,
          masterKnightId: master.knight_id,
          category,
          sisterUuids: sisters.map((s) => s.id),
          sisterTitles: sisters.map((s) => s.title),
          similarityScore: Number(bestSim.toFixed(4)),
          combinedSources,
          proCapacityHeadroom: Math.max(0, NOTEBOOKLM_PRO_SOURCE_CAP - combinedSources),
          reason:
            bestSim >= 1
              ? 'SHARED_KNIGHT_OR_EXACT_TITLE_DUPLICATE'
              : `HIGH_DOMAIN_TAG_OVERLAP (jaccard=${bestSim})`,
        });
      }
    }
  }

  return candidates
    .sort(
      (a, b) =>
        b.sisterUuids.length - a.sisterUuids.length || b.similarityScore - a.similarityScore,
    )
    .slice(0, maxCandidates);
}

/**
 * Audit all 321 notebooks across the CloudBrain manifest:
 * - Flag notebooks at or above the 50-source Clean Threshold
 * - Flag notebooks approaching the 225-source Mitosis warning
 * - Detect Likewise Notebook Merge candidates
 * - Detect Knights overloaded onto the WorldTree Root UUID
 */
export function auditCloudBrainManifest(
  manifest: NotebookManifestFile,
  options?: {
    cleanThreshold?: number;
    mitosisWarningThreshold?: number;
    jaccardThreshold?: number;
    staleDaysThreshold?: number;
    nowMs?: number;
  },
): CloudBrainAuditSummary {
  const cleanThreshold = options?.cleanThreshold ?? DEFAULT_CLEAN_SOURCE_THRESHOLD;
  const mitosisWarning = options?.mitosisWarningThreshold ?? DEFAULT_MITOSIS_WARNING_THRESHOLD;
  const nowMs = options?.nowMs ?? Date.now();
  const staleCutoffMs = nowMs - (options?.staleDaysThreshold ?? 7) * 86_400_000;

  const entries = Object.values(manifest.notebooks ?? {}).filter(
    (entry) => entry.status !== 'ABSORBED' && entry.status !== 'ARCHIVED_EMPTY',
  );
  const overCleanThreshold: CloudBrainAuditSummary['overCleanThreshold'] = [];
  const rootUuidOverloads: RootUuidOverloadEntry[] = [];
  let overMitosisWarningCount = 0;
  let staleManifestCount = 0;

  for (const entry of entries) {
    const sources = sourceCount(entry);
    const uuid = entry.canonical_uuid ?? entry.id;

    if (sources >= cleanThreshold) {
      overCleanThreshold.push({
        uuid,
        title: entry.title,
        knightId: entry.knight_id,
        category: entry.category,
        sourcesLive: sources,
        utilizationPct: Number(((sources / NOTEBOOKLM_PRO_SOURCE_CAP) * 100).toFixed(1)),
      });
    }
    if (sources >= mitosisWarning) {
      overMitosisWarningCount += 1;
    }

    if (
      uuid === WORLDTREE_ROOT_UUID &&
      entry.knight_id &&
      entry.knight_id.toUpperCase() !== 'WORLD_TREE'
    ) {
      rootUuidOverloads.push({
        notebookUuid: uuid,
        knightId: entry.knight_id,
        title: entry.title,
        category: entry.category,
        sourcesLive: sources,
      });
    }

    const lastSeenRaw = (entry as unknown as { last_seen_live?: string }).last_seen_live;
    if (lastSeenRaw) {
      const parsedMs = Date.parse(lastSeenRaw);
      if (Number.isFinite(parsedMs) && parsedMs < staleCutoffMs) {
        staleManifestCount += 1;
      }
    }
  }

  overCleanThreshold.sort((a, b) => b.sourcesLive - a.sourcesLive);
  const likewiseMergeCandidates = findLikewiseMergeCandidates(manifest, {
    jaccardThreshold: options?.jaccardThreshold,
  });

  return {
    auditedAt: new Date(nowMs).toISOString(),
    totalNotebooks: manifest.total_notebooks ?? entries.length,
    overCleanThresholdCount: overCleanThreshold.length,
    overCleanThreshold,
    overMitosisWarningCount,
    likewiseMergeCandidates,
    rootUuidOverloads,
    staleManifestCount,
  };
}

export interface ManifestConsolidationResult {
  consolidatedAt: string;
  rootFixed: boolean;
  mergedGroups: number;
  sistersAbsorbed: number;
  activeNotebooksRemaining: number;
  absorbedDetails: Array<{
    masterUuid: string;
    masterTitle: string;
    sisterUuids: string[];
  }>;
}

/**
 * Apply approved Likewise Notebook Merges and WorldTree Root UUID reconciliation
 * to a NOTEBOOK_MANIFEST.json object (pure in-memory mutation, caller persists atomically).
 */
export function applyManifestConsolidation(
  manifest: NotebookManifestFile,
  options?: { nowMs?: number; refreshLastSeen?: boolean },
): ManifestConsolidationResult {
  const nowMs = options?.nowMs ?? Date.now();
  const timestamp = new Date(nowMs).toISOString();
  let rootFixed = false;

  // 1. Fix WorldTree Root UUID ownership if overloaded by another Knight
  const rootEntry = manifest.notebooks?.[WORLDTREE_ROOT_UUID];
  if (rootEntry && rootEntry.knight_id?.toUpperCase() !== 'WORLD_TREE') {
    rootEntry.knight_id = 'WORLD_TREE';
    rootEntry.is_sovereign_workspace = true;
    const tags = new Set(rootEntry.domain_tags ?? []);
    tags.add('world_tree');
    tags.add('worldtree');
    tags.add('root');
    rootEntry.domain_tags = [...tags];
    rootFixed = true;
  }

  // 2. Absorb Likewise Sister Notebooks into their Canonical Master Hubs
  const candidates = findLikewiseMergeCandidates(manifest);
  const absorbedDetails: ManifestConsolidationResult['absorbedDetails'] = [];
  let sistersAbsorbed = 0;

  for (const candidate of candidates) {
    const master = manifest.notebooks?.[candidate.masterUuid];
    if (!master) continue;

    const masterMutable = master as NotebookManifestEntry & {
      absorbed_notebooks?: string[];
      absorbed_notebook_count?: number;
      last_seen_live?: string;
    };
    const absorbedSet = new Set<string>(masterMutable.absorbed_notebooks ?? []);
    const mergedTags = new Set<string>(master.domain_tags ?? []);
    const newlyAbsorbed: string[] = [];

    for (const sisterUuid of candidate.sisterUuids) {
      if (sisterUuid === candidate.masterUuid) continue;
      const sister = manifest.notebooks?.[sisterUuid] as
        | (NotebookManifestEntry & {
            is_duplicate?: boolean;
            absorbed_into?: string;
            absorbed_at?: string;
          })
        | undefined;
      if (!sister || sister.status === 'ABSORBED') continue;

      sister.status = 'ABSORBED';
      sister.is_duplicate = true;
      sister.canonical_uuid = candidate.masterUuid;
      sister.absorbed_into = candidate.masterUuid;
      sister.absorbed_at = timestamp;
      absorbedSet.add(sisterUuid);
      newlyAbsorbed.push(sisterUuid);
      sistersAbsorbed += 1;

      for (const tag of sister.domain_tags ?? []) {
        mergedTags.add(tag);
      }
    }

    if (newlyAbsorbed.length > 0) {
      masterMutable.absorbed_notebooks = [...absorbedSet];
      masterMutable.absorbed_notebook_count = absorbedSet.size;
      master.domain_tags = [...mergedTags];
      masterMutable.last_seen_live = timestamp;
      absorbedDetails.push({
        masterUuid: candidate.masterUuid,
        masterTitle: candidate.masterTitle,
        sisterUuids: newlyAbsorbed,
      });
    }
  }

  // 3. Optionally refresh last_seen_live across active entries
  const activeEntries = Object.values(manifest.notebooks ?? {}).filter(
    (e) => e.status !== 'ABSORBED',
  );
  if (options?.refreshLastSeen) {
    for (const entry of activeEntries) {
      (entry as NotebookManifestEntry & { last_seen_live?: string }).last_seen_live = timestamp;
    }
  }

  const manifestMeta = manifest as NotebookManifestFile & {
    last_optimized_at?: string;
    clean_source_threshold?: number;
  };
  manifestMeta.last_optimized_at = timestamp;
  manifestMeta.clean_source_threshold = DEFAULT_CLEAN_SOURCE_THRESHOLD;

  return {
    consolidatedAt: timestamp,
    rootFixed,
    mergedGroups: absorbedDetails.length,
    sistersAbsorbed,
    activeNotebooksRemaining: activeEntries.length,
    absorbedDetails,
  };
}

export interface FleetConsolidationPlan {
  consolidatedAt: string;
  activeBefore: number;
  activeAfter: number;
  totalReduced: number;
  emptyZombiesArchived: number;
  duplicateKnightsAbsorbed: number;
  relatableMicroNotebooksAbsorbed: number;
  reclassifiedCount: number;
  archivedEmptyUuids: string[];
  mergedGroups: Array<{
    masterUuid: string;
    masterTitle: string;
    category: string;
    combinedSources: number;
    absorbedCount: number;
    absorbedTitles: string[];
  }>;
}

const DOMAIN_CLASSIFIERS: Array<{ category: string; pattern: RegExp }> = [
  {
    category: 'CAMELOT_SYSTEMS_ARCHITECTURE',
    pattern:
      /camelot|merlin|anya|bifrost|bifröst|heimdall|excalibur|knight|world.?tree|lakisha|mnemosyne|alexandria|codex|sentinel|boris|helios|vkg|ukg|toon|leech|cybertronia|sovereign/i,
  },
  {
    category: 'MARKETING_WEALTH_BRAND',
    pattern:
      /1vizion|vizion|rcrds|head.?artworks|shopify|fragrance|perfume|scent|packaging|marketing|brand|seo|ecommerce|keychain|lisa|store|youtube|suno|kickbox|music|video|concert|tri /i,
  },
  {
    category: 'PERSONAL_FINANCE_REALESTATE',
    pattern:
      /tax|finance|credit|real.?estate|llc|business|money|invest|wealth|bank|loan|legal|contract|patent|trademark|luxora|crypto|payment/i,
  },
  {
    category: 'AI_MULTIAGENT_RESEARCH',
    pattern:
      /\bai\b|agent|llm|prompt|claude|gemini|mcp|swarm|rag|vector|neural|research|model|openclaw|chimera|hyperagent/i,
  },
  {
    category: 'CODEBASES_DEV_TOOLING',
    pattern:
      /code|rust|zig|vulkan|webgpu|nextjs|react|docker|linux|vps|git|github|typescript|node|wasm|cli|compiler|ide|terminal|api/i,
  },
];

function inferCanonicalCategory(title: string, currentCategory: string): string {
  if (
    currentCategory &&
    currentCategory !== 'LIVE_FLEET_UNCLASSIFIED' &&
    currentCategory !== 'SPECIALIZED_SUBSTRATES'
  ) {
    return currentCategory;
  }
  for (const rule of DOMAIN_CLASSIFIERS) {
    if (rule.pattern.test(title)) return rule.category;
  }
  return currentCategory || 'SPECIALIZED_SUBSTRATES';
}

/**
 * Lady Mnemosyne Fleet-Wide Consolidation (335 -> Unified Accessible Master Hubs):
 * 1. Archives 0-source non-sovereign empty/zombie notebooks (`status: 'ARCHIVED_EMPTY'`).
 * 2. Reclassifies `LIVE_FLEET_UNCLASSIFIED` notebooks into canonical domain categories.
 * 3. Absorbs exact duplicate Knight aliases (e.g., SIR_HELIO -> SIR HELIOS, SIR_BORIS -> SIR BORIS)
 *    and micro-notebooks (<= 15 sources) into the highest-affinity Master Hub in the same domain
 *    while staying strictly under 250 combined sources (safe Pro 300-source headroom)
 *    and NEVER absorbing distinct Sovereign Knight Workspaces or WorldTree Root.
 */
export function consolidateFleetToRelatableHubs(
  manifest: NotebookManifestFile,
  options?: { maxMicroSources?: number; maxCombinedSources?: number; nowMs?: number },
): FleetConsolidationPlan {
  const maxMicroSources = options?.maxMicroSources ?? 15;
  const maxCombinedSources = options?.maxCombinedSources ?? 250;
  const nowMs = options?.nowMs ?? Date.now();
  const timestamp = new Date(nowMs).toISOString();

  const allEntries = Object.values(manifest.notebooks ?? {});
  const activeBeforeList = allEntries.filter(
    (e) => e.status !== 'ABSORBED' && e.status !== 'ARCHIVED_EMPTY',
  );
  const activeBefore = activeBeforeList.length;

  const archivedEmptyUuids: string[] = [];
  let reclassifiedCount = 0;
  let duplicateKnightsAbsorbed = 0;
  let relatableMicroNotebooksAbsorbed = 0;

  // Step 1: Archive 0-source non-sovereign empty zombies & reclassify LIVE_FLEET_UNCLASSIFIED
  for (const entry of activeBeforeList) {
    if (entry.id === WORLDTREE_ROOT_UUID) continue;
    const sources = sourceCount(entry);
    const mutable = entry as NotebookManifestEntry & {
      archived_at?: string;
      last_seen_live?: string;
    };

    if (sources === 0 && !entry.is_sovereign_workspace) {
      mutable.status = 'ARCHIVED_EMPTY';
      mutable.archived_at = timestamp;
      archivedEmptyUuids.push(entry.id);
      continue;
    }

    const inferred = inferCanonicalCategory(entry.title ?? '', entry.category ?? '');
    if (inferred !== entry.category) {
      entry.category = inferred;
      reclassifiedCount += 1;
    }
  }

  // Step 2: Merge explicit duplicate Knight workspace aliases (SIR_HELIO -> SIR HELIOS, SIR_BORIS -> SIR BORIS)
  const remainingActive = Object.values(manifest.notebooks ?? {}).filter(
    (e) => e.status !== 'ABSORBED' && e.status !== 'ARCHIVED_EMPTY',
  );

  const knightWorkspaceByNorm = new Map<string, NotebookManifestEntry[]>();
  for (const entry of remainingActive) {
    if (!entry.is_sovereign_workspace) continue;
    const norm = (entry.title ?? '')
      .toLowerCase()
      .replace(/^sovereign_workspace:\s*/i, '')
      .replace(/[^a-z0-9]+/g, '')
      .replace(/^sirhelio$/, 'sirhelios');
    if (!norm) continue;
    const list = knightWorkspaceByNorm.get(norm) ?? [];
    list.push(entry);
    knightWorkspaceByNorm.set(norm, list);
  }

  const absorbedByMaster = new Map<
    string,
    { master: NotebookManifestEntry; titles: string[]; count: number }
  >();

  const recordAbsorption = (master: NotebookManifestEntry, sister: NotebookManifestEntry) => {
    const mMut = master as NotebookManifestEntry & {
      absorbed_notebooks?: string[];
      absorbed_notebook_count?: number;
      sources_live?: number;
      last_seen_live?: string;
    };
    const sMut = sister as NotebookManifestEntry & {
      is_duplicate?: boolean;
      absorbed_into?: string;
      absorbed_at?: string;
    };
    const absorbedSet = new Set<string>(mMut.absorbed_notebooks ?? []);
    absorbedSet.add(sister.id);
    mMut.absorbed_notebooks = [...absorbedSet];
    mMut.absorbed_notebook_count = absorbedSet.size;
    mMut.sources_live = sourceCount(master) + sourceCount(sister);
    mMut.last_seen_live = timestamp;

    const tags = new Set<string>(master.domain_tags ?? []);
    for (const tag of sister.domain_tags ?? []) tags.add(tag);
    master.domain_tags = [...tags];

    sMut.status = 'ABSORBED';
    sMut.is_duplicate = true;
    sMut.canonical_uuid = master.id;
    sMut.absorbed_into = master.id;
    sMut.absorbed_at = timestamp;

    const rec = absorbedByMaster.get(master.id) ?? { master, titles: [], count: 0 };
    rec.titles.push(sister.title || sister.id);
    rec.count += 1;
    absorbedByMaster.set(master.id, rec);
  };

  for (const group of knightWorkspaceByNorm.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => sourceCount(b) - sourceCount(a));
    const master = group[0];
    for (let i = 1; i < group.length; i += 1) {
      const sis = group[i];
      if (sourceCount(master) + sourceCount(sis) > maxCombinedSources) continue;
      recordAbsorption(master, sis);
      duplicateKnightsAbsorbed += 1;
    }
  }

  // Step 3: Consolidate micro-notebooks (<= maxMicroSources, non-sovereign) into canonical category master hubs
  const postKnightActive = Object.values(manifest.notebooks ?? {}).filter(
    (e) => e.status !== 'ABSORBED' && e.status !== 'ARCHIVED_EMPTY',
  );
  const byCategory = new Map<string, NotebookManifestEntry[]>();
  for (const entry of postKnightActive) {
    if (entry.id === WORLDTREE_ROOT_UUID) continue;
    const cat = entry.category || 'SPECIALIZED_SUBSTRATES';
    const list = byCategory.get(cat) ?? [];
    list.push(entry);
    byCategory.set(cat, list);
  }

  for (const group of byCategory.values()) {
    if (group.length < 2) continue;
    // Masters: non-micro hubs (or largest hub) under maxCombinedSources
    const masters = group
      .filter((e) => !e.is_sovereign_workspace && sourceCount(e) < maxCombinedSources)
      .sort((a, b) => sourceCount(b) - sourceCount(a));
    if (masters.length === 0) continue;

    const micros = group
      .filter(
        (e) =>
          !e.is_sovereign_workspace &&
          sourceCount(e) > 0 &&
          sourceCount(e) <= maxMicroSources &&
          e.id !== masters[0].id,
      )
      .sort((a, b) => sourceCount(a) - sourceCount(b));

    for (const micro of micros) {
      if (micro.status === 'ABSORBED') continue;
      // Pick the first master with capacity headroom (preferring lexical title overlap)
      const microTokens = new Set(normalizeTitleTokens(micro.title ?? ''));
      let bestMaster: NotebookManifestEntry | undefined;
      let bestScore = -1;

      for (const candidate of masters) {
        if (candidate.id === micro.id || candidate.status === 'ABSORBED') continue;
        if (sourceCount(candidate) + sourceCount(micro) > maxCombinedSources) continue;
        const sim = jaccardSimilarity(
          microTokens,
          new Set(normalizeTitleTokens(candidate.title ?? '')),
        );
        // Prefer semantic match first, else highest-headroom primary category master
        const score = sim * 10 + (sourceCount(candidate) >= 15 ? 1 : 0);
        if (score > bestScore) {
          bestScore = score;
          bestMaster = candidate;
        }
      }

      if (bestMaster) {
        recordAbsorption(bestMaster, micro);
        relatableMicroNotebooksAbsorbed += 1;
      }
    }
  }

  const activeAfter = Object.values(manifest.notebooks ?? {}).filter(
    (e) => e.status !== 'ABSORBED' && e.status !== 'ARCHIVED_EMPTY',
  ).length;

  const mergedGroups = [...absorbedByMaster.values()]
    .map(({ master, titles, count }) => ({
      masterUuid: master.id,
      masterTitle: master.title,
      category: master.category,
      combinedSources: sourceCount(master),
      absorbedCount: count,
      absorbedTitles: titles,
    }))
    .sort((a, b) => b.absorbedCount - a.absorbedCount);

  return {
    consolidatedAt: timestamp,
    activeBefore,
    activeAfter,
    totalReduced: activeBefore - activeAfter,
    emptyZombiesArchived: archivedEmptyUuids.length,
    duplicateKnightsAbsorbed,
    relatableMicroNotebooksAbsorbed,
    reclassifiedCount,
    archivedEmptyUuids,
    mergedGroups,
  };
}
