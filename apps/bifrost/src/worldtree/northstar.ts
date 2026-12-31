// SPDX-License-Identifier: MIT
// Lady Mnemosyne 5-Tier Signal Grader, 50-Source Cleaner & Merlin TOON Crystal Compiler.

import crypto from 'node:crypto';
import { isAirGappedPayload } from './cascade';
import {
  DEFAULT_CLEAN_SOURCE_THRESHOLD,
  DEFAULT_MITOSIS_HARD_THRESHOLD,
  DEFAULT_MITOSIS_WARNING_THRESHOLD,
  DEFAULT_NORTHSTAR_DRIFT_THRESHOLD,
  type GradedSource,
  type NorthstarAnalysis,
  type NotebookManifestEntry,
  type OpenNotebookTissueEntry,
  type SignalGrade,
  WORLDTREE_ROOT_UUID,
} from './contracts';

const LEGACY_PYTHON_PATTERN = /\b[\w/.-]+\.py\b|<=200\s*LOC|python\s+bin\/|pytest/i;
const CONSTITUTIONAL_ANCHOR_PATTERN =
  /NORTHSTAR|CONSTITUTION|νKG_CRYSTAL|VKG_CRYSTAL|GLOBAL LAW|SYSTEM_INSTRUCTION|MASTER SYNTHESIS/i;

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 2);
}

export function fingerprintContent(title: string, content: string): string {
  const normalized = `${title.trim().toLowerCase()}::${content.trim().replace(/\s+/g, ' ').toLowerCase()}`;
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

export function computeNorthstarAlignment(
  entryText: string,
  northstarGoal: string,
  domainTags: string[],
): number {
  const goalTokens = new Set([...tokenize(northstarGoal), ...domainTags.flatMap(tokenize)]);
  if (goalTokens.size === 0) return 0.6;
  const entryTokens = new Set(tokenize(entryText));
  if (entryTokens.size === 0) return 0;

  let overlap = 0;
  for (const token of goalTokens) {
    if (entryTokens.has(token)) overlap += 1;
  }
  const denom = Math.min(goalTokens.size, 12);
  return Number(Math.min(1, overlap / Math.max(denom, 1)).toFixed(4));
}

export interface AnalyzeNorthstarOptions {
  knightId: string;
  notebook?: NotebookManifestEntry;
  northstarGoal?: string;
  entries: OpenNotebookTissueEntry[];
  cleanThreshold?: number;
  driftThreshold?: number;
  mitosisWarningThreshold?: number;
  mitosisHardThreshold?: number;
  routeTarget?: (query: string) => NotebookManifestEntry | undefined;
}

/**
 * Lady Mnemosyne 5-Tier Signal Grading & Northstar Drift Analysis.
 * Triggers clean at >= 50 sources (configurable) and mitosis on sustained drift or high capacity.
 */
export function analyzeNorthstarDrift(options: AnalyzeNorthstarOptions): NorthstarAnalysis {
  const cleanThreshold = options.cleanThreshold ?? DEFAULT_CLEAN_SOURCE_THRESHOLD;
  const driftThreshold = options.driftThreshold ?? DEFAULT_NORTHSTAR_DRIFT_THRESHOLD;
  const mitosisHard = options.mitosisHardThreshold ?? DEFAULT_MITOSIS_HARD_THRESHOLD;
  const mitosisWarn = options.mitosisWarningThreshold ?? DEFAULT_MITOSIS_WARNING_THRESHOLD;

  const notebookUuid =
    options.notebook?.canonical_uuid ?? options.notebook?.id ?? WORLDTREE_ROOT_UUID;
  const domainTags = options.notebook?.domain_tags ?? [options.knightId.toLowerCase()];
  const northstarGoal =
    options.northstarGoal ??
    options.notebook?.hub_role ??
    options.notebook?.title ??
    `Sovereign Workspace ${options.knightId}`;

  const seenFingerprints = new Set<string>();
  const gradedSources: GradedSource[] = [];
  const gradeCounts: Record<SignalGrade, number> = { S: 0, A: 0, B: 0, C: 0, D: 0 };

  let duplicateCount = 0;
  let driftedCount = 0;
  let legacyPythonRefCount = 0;
  let alignmentSum = 0;

  for (let i = 0; i < options.entries.length; i += 1) {
    const entry = options.entries[i];
    const text = `${entry.title} ${entry.content} ${(entry.tags ?? []).join(' ')}`;
    const fingerprint = fingerprintContent(entry.title, entry.content);
    const isDuplicate = seenFingerprints.has(fingerprint);
    seenFingerprints.add(fingerprint);

    const alignmentScore = computeNorthstarAlignment(text, northstarGoal, domainTags);
    const hasLegacyPythonRef = LEGACY_PYTHON_PATTERN.test(text);
    const isAirGapped = isAirGappedPayload(text);
    const isConstitutional = CONSTITUTIONAL_ANCHOR_PATTERN.test(entry.title);

    if (isDuplicate) duplicateCount += 1;
    if (hasLegacyPythonRef) legacyPythonRefCount += 1;
    alignmentSum += alignmentScore;

    let grade: SignalGrade;
    let reason: string;
    let recommendedTargetUuid: string | undefined;

    if (isDuplicate) {
      grade = 'D';
      reason = 'EXACT_SHA256_DUPLICATE';
    } else if (isConstitutional) {
      grade = 'S';
      reason = 'NORTHSTAR_CONSTITUTIONAL_ANCHOR';
    } else if (hasLegacyPythonRef && alignmentScore >= 0.2) {
      grade = 'C';
      reason = 'COMPACTION_CANDIDATE_LEGACY_PY_REF';
    } else if (alignmentScore < driftThreshold) {
      driftedCount += 1;
      grade = 'D';
      reason = `OFF_NORTHSTAR_DRIFT (${alignmentScore} < ${driftThreshold})`;
      const routed = options.routeTarget?.(`${entry.title} ${entry.content.slice(0, 240)}`);
      if (routed && (routed.canonical_uuid ?? routed.id) !== notebookUuid) {
        recommendedTargetUuid = routed.canonical_uuid ?? routed.id;
      }
    } else if (alignmentScore >= 0.7 && !hasLegacyPythonRef) {
      grade = 'A';
      reason = 'HIGH_ALIGNMENT_SIGNAL';
    } else if (alignmentScore >= 0.5) {
      grade = 'B';
      reason = 'SUPPORTING_REFERENCE';
    } else {
      grade = 'C';
      reason = hasLegacyPythonRef
        ? 'COMPACTION_CANDIDATE_LEGACY_PY_REF'
        : 'VERBOSE_REDUNDANT_COMPACTION_CANDIDATE';
    }

    gradeCounts[grade] += 1;
    gradedSources.push({
      index: i,
      title: entry.title,
      fingerprint,
      grade,
      alignmentScore,
      isDuplicate,
      hasLegacyPythonRef,
      isAirGapped,
      recommendedTargetUuid,
      reason,
    });
  }

  const totalSources = options.entries.length;
  const uniqueSources = totalSources - duplicateCount;
  const averageAlignment = totalSources > 0 ? Number((alignmentSum / totalSources).toFixed(4)) : 1;

  const needsClean = totalSources >= cleanThreshold || duplicateCount > 0;
  const needsMitosis =
    uniqueSources >= mitosisHard ||
    (uniqueSources >= mitosisWarn && driftedCount >= 10) ||
    driftedCount >= 15;

  return {
    knightId: options.knightId,
    notebookUuid,
    northstarGoal,
    totalSources,
    uniqueSources,
    duplicateCount,
    driftedCount,
    legacyPythonRefCount,
    averageAlignment,
    needsClean,
    needsMitosis,
    gradeCounts,
    gradedSources,
  };
}

/**
 * Merlin TOON Distillation Crystal Compiler (v3.3-PRIME).
 * Compacts Grade C / redundant notes into a high-density, zero-entropy crystal.
 */
export function compileMerlinToonCrystal(
  knightId: string,
  notebookUuid: string,
  northstarGoal: string,
  compactedEntries: OpenNotebookTissueEntry[],
  timestampIso: string,
): { title: string; content: string } {
  const title = `💎 [νKG_CRYSTAL]: Ω_MERLIN_DISTILLER_${knightId} (${timestampIso.slice(0, 10)})`;
  const bullets = compactedEntries.slice(0, 25).map((e) => {
    const snippet = e.content.replace(/\s+/g, ' ').trim().slice(0, 180);
    return `- **${e.title}**: ${snippet}`;
  });
  const content = [
    `@ctx|camelot-os.dev/ukg/v10001/crystal @typ|Merlin_TOON_Crystal id|Ω_DISTILL_${knightId}`,
    `|🧠⊗(⚡💬)⟩ ⟨MERLIN_Ω:TOON_v3.3 ⊕ LADY_MNEMOSYNE:COMPACT ⊕ KNIGHT:${knightId} ⊕ UUID:${notebookUuid}⟩`,
    `Northstar Goal: ${northstarGoal}`,
    `Compacted Sources: ${compactedEntries.length} -> 1 Living Crystal`,
    '',
    '### Distilled Signal Ledger',
    ...bullets,
    '',
    '[Ω-TITAN-Σ:λ24-χ:UQLE-WEB4-LEECH-0xVIZION_INFINITY_SEALED]',
  ].join('\n');

  return { title, content };
}

export interface AlphaOmegaDistillResult {
  title: string;
  content: string;
  symbolectGlyph: string;
  rawBytes: number;
  distilledBytes: number;
  compressionPct: number;
}

/**
 * //alpha-omega distiller (Activates autonomously at >= 150 sources):
 * Compresses the notebook into a TOON Spec v3.3-PRIME Crystal and emits
 * a Triple-QFT Symbolect Compression Glyph for Master_Compendium.md.
 */
export function executeAlphaOmegaDistiller(
  knightId: string,
  notebookUuid: string,
  northstarGoal: string,
  entries: OpenNotebookTissueEntry[],
  timestampIso: string,
): AlphaOmegaDistillResult {
  const rawBytes = Buffer.byteLength(JSON.stringify(entries), 'utf8');
  const crystal = compileMerlinToonCrystal(
    knightId,
    notebookUuid,
    northstarGoal,
    entries,
    timestampIso,
  );
  const distilledBytes = Buffer.byteLength(crystal.content, 'utf8');
  const compressionPct =
    rawBytes > 0 ? Number((Math.max(0, 1 - distilledBytes / rawBytes) * 100).toFixed(2)) : 0;
  const symbolectGlyph = `|🧠⊗(⚡💬)⟩ ⟨Ω_ALPHA_OMEGA_DISTILLER:150_SRC ⊕ ANYA_Ω:L7 ⊕ MERLIN_Ω:TOON_v3.3 ⊕ HUB:${knightId} ⊕ UUID:${notebookUuid.slice(0, 8)} ⊕ SRC:${entries.length} ⊕ COMP:${compressionPct}% ⊕ TS:${timestampIso.slice(0, 10)}⟩`;

  return {
    title: `💎 [νKG_CRYSTAL]: Ω_ALPHA_OMEGA_DISTILLER_${knightId} (${timestampIso.slice(0, 10)})`,
    content: `${symbolectGlyph}\n${crystal.content}`,
    symbolectGlyph,
    rawBytes,
    distilledBytes,
    compressionPct,
  };
}
