// SPDX-License-Identifier: MIT

export const WORLDTREE_ROOT_UUID = 'a0a4bfb9-e847-4c38-be39-7aee398f0795';

export type WorldTreeTier =
  | 'tier1_flash'
  | 'tier2_vector'
  | 'tier3_vfs'
  | 'tier4_cloudbrain'
  | 'miss';

export type TierHealthStatus = 'online' | 'degraded' | 'offline' | 'unconfigured';

export type DataClassification = 'public' | 'internal' | 'confidential' | 'restricted';

export interface NotebookManifestEntry {
  id: string;
  title: string;
  category: string;
  knight_id?: string;
  is_sovereign_workspace?: boolean;
  canonical_uuid?: string;
  anchor_tether?: string;
  status?: string;
  domain_tags?: string[];
  hub_type?: string;
  hub_role?: string;
  sources_live?: number;
}

export interface NotebookManifestFile {
  version: string;
  total_notebooks: number;
  worldtree_root_uuid: string;
  categories: string[];
  notebooks: Record<string, NotebookManifestEntry>;
}

export interface NotebookManifestSummary {
  loaded: boolean;
  version: string;
  totalNotebooks: number;
  activeSovereignKnights: number;
  worldTreeRootUuid: string;
  categories: string[];
  manifestPath: string;
}

export interface OpenNotebookTissueEntry {
  knight_id: string;
  worldtree_home?: string;
  artifact_type?: string;
  title: string;
  content: string;
  vfs_path?: string;
  mempalace_wing?: string;
  open_viking_tether?: string;
  updated_at?: string;
  tags?: string[];
}

export interface WorldTreeQueryRequest {
  query: string;
  knightId?: string;
  category?: string;
  tenantId?: string;
  dataClassification?: DataClassification;
  maxTier?: 1 | 2 | 3 | 4;
  bypassCache?: boolean;
  forceTier4?: boolean;
  queryMode?: 'cascade' | 'hybrid';
  topK?: number;
}

export interface WorldTreeHit {
  tier: WorldTreeTier;
  source: string;
  score: number;
  title?: string;
  content: string;
  knightId?: string;
  notebookUuid?: string;
  vfsPath?: string;
  metadata?: Record<string, unknown>;
}

export interface TierTraceEntry {
  tier: WorldTreeTier;
  status: 'hit' | 'miss' | 'skipped' | 'blocked' | 'error';
  latencyMs: number;
  detail?: string;
}

export interface WorldTreeQueryResponse {
  queryId: string;
  query: string;
  resolvedTier: WorldTreeTier;
  cacheHit: boolean;
  airGapped: boolean;
  latencyMs: number;
  tokenSavingsEstimate: number;
  worldTreeRootUuid: string;
  matchedNotebook?: NotebookManifestEntry;
  hits: WorldTreeHit[];
  tierTrace: TierTraceEntry[];
}

export interface WorldTreeWriteRequest {
  knightId: string;
  title: string;
  content: string;
  artifactType?: 'note' | 'crystal' | 'telemetry';
  tags?: string[];
  promoteToCloudBrain?: boolean;
}

export interface WorldTreeWriteResponse {
  ok: boolean;
  knightId: string;
  vfsPath: string;
  cacheInvalidated: boolean;
  tiersUpdated: WorldTreeTier[];
  notebookUuid: string;
  timestamp: string;
}

export interface WorldTreeCascadeMetrics {
  totalQueries: number;
  hitsByTier: Record<WorldTreeTier, number>;
  tokenReductionPct: number;
  l1CacheEntries: number;
  l1MaxEntries: number;
  airGappedBlocks: number;
}

export interface WorldTreeCascadeStatus {
  worldTreeRootUuid: string;
  tiers: {
    tier1_flash: { status: TierHealthStatus; sidecarUrl?: string; l1Entries: number };
    tier2_vector: { status: TierHealthStatus; qdrantUrl?: string; memcastleUrl?: string };
    tier3_vfs: { status: TierHealthStatus; openNotebookDir: string; manifestLoaded: boolean };
    tier4_cloudbrain: {
      status: TierHealthStatus;
      mode: 'RELAY_CONFIGURED' | 'AUTH_PRESENT_UNVERIFIED' | 'OFFLINE_DISABLED' | 'UNCONFIGURED';
      relayConfigured: boolean;
    };
  };
  manifest: NotebookManifestSummary;
  metrics: WorldTreeCascadeMetrics;
}

// ── Living Camelot-OS Autonomous Notebook Optimizer & Consolidator Contracts ──

export const DEFAULT_CLEAN_SOURCE_THRESHOLD = 50;
export const DEFAULT_ALPHA_OMEGA_DISTILL_THRESHOLD = 150;
export const DEFAULT_MITOSIS_WARNING_THRESHOLD = 225;
export const DEFAULT_MITOSIS_HARD_THRESHOLD = 255;
export const NOTEBOOKLM_PRO_SOURCE_CAP = 300;
export const DEFAULT_NORTHSTAR_DRIFT_THRESHOLD = 0.35;
export const DEFAULT_LIKEWISE_JACCARD_THRESHOLD = 0.55;
export const MAX_AUTONOMOUS_PRUNE_COUNT = 10;

export type SignalGrade = 'S' | 'A' | 'B' | 'C' | 'D';

export interface GradedSource {
  index: number;
  title: string;
  fingerprint: string;
  grade: SignalGrade;
  alignmentScore: number;
  isDuplicate: boolean;
  hasLegacyPythonRef: boolean;
  isAirGapped: boolean;
  recommendedTargetUuid?: string;
  reason: string;
}

export interface NorthstarAnalysis {
  knightId: string;
  notebookUuid: string;
  northstarGoal: string;
  totalSources: number;
  uniqueSources: number;
  duplicateCount: number;
  driftedCount: number;
  legacyPythonRefCount: number;
  averageAlignment: number;
  needsClean: boolean;
  needsMitosis: boolean;
  gradeCounts: Record<SignalGrade, number>;
  gradedSources: GradedSource[];
}

export interface LikewiseMergeCandidate {
  candidateId: string;
  masterUuid: string;
  masterTitle: string;
  masterKnightId?: string;
  category: string;
  sisterUuids: string[];
  sisterTitles: string[];
  similarityScore: number;
  combinedSources: number;
  proCapacityHeadroom: number;
  reason: string;
}

export interface RootUuidOverloadEntry {
  notebookUuid: string;
  knightId: string;
  title: string;
  category: string;
  sourcesLive: number;
}

export interface CloudBrainAuditSummary {
  auditedAt: string;
  totalNotebooks: number;
  overCleanThresholdCount: number;
  overCleanThreshold: Array<{
    uuid: string;
    title: string;
    knightId?: string;
    category: string;
    sourcesLive: number;
    utilizationPct: number;
  }>;
  overMitosisWarningCount: number;
  likewiseMergeCandidates: LikewiseMergeCandidate[];
  rootUuidOverloads: RootUuidOverloadEntry[];
  staleManifestCount: number;
}

export type ProposalKind =
  | 'PRUNE_OVER_LIMIT'
  | 'MITOSIS_SPLIT'
  | 'MERGE_LIKEWISE_NOTEBOOKS'
  | 'DETACH_ROOT_UUID';

export type ProposalStatus =
  | 'PENDING_HITL'
  | 'APPROVED'
  | 'REJECTED'
  | 'EXECUTED'
  | 'EXECUTION_FAILED';

export interface OptimizationProposal {
  proposalId: string;
  kind: ProposalKind;
  status: ProposalStatus;
  createdAt: string;
  updatedAt: string;
  governor: 'ANYA_OMEGA';
  councilSigners: string[];
  targetNotebookUuid: string;
  targetTitle: string;
  knightId?: string;
  summary: string;
  impactCount: number;
  payload: Record<string, unknown>;
  decisionNote?: string;
  executionError?: string;
}

export interface AutonomousCleanReceipt {
  knightId: string;
  notebookUuid: string;
  triggeredByThreshold: boolean;
  alphaOmegaDistilled: boolean;
  alphaOmegaGlyph?: string;
  compendiumUpdated?: boolean;
  sourcesBefore: number;
  sourcesAfter: number;
  duplicatesRemoved: number;
  crystalCompacted: boolean;
  crystalTitle?: string;
  driftedTagged: number;
  proposalsStaged: string[];
}

export interface RootRollupReceipt {
  ok: boolean;
  rolledUpKnights: string[];
  entriesIncluded: number;
  legacyPythonFlagged: number;
  vfsPath: string;
  timestamp: string;
}

export interface NotebookVerificationCheck {
  notebookUuid: string;
  title: string;
  sourcesLive: number;
  underCleanThreshold: boolean;
  hasLivingCrystal: boolean;
  absorbedCount: number;
  liveRelayVerified: boolean;
  status: 'VERIFIED_OPTIMIZED' | 'NEEDS_CLEAN' | 'NEEDS_MITOSIS' | 'UNVERIFIED_OFFLINE';
}

export interface OptimizationVerificationReceipt {
  verifiedAt: string;
  worldTreeRootUuid: string;
  liveRelayReachable: boolean;
  checkedCount: number;
  optimizedCount: number;
  needsCleanCount: number;
  needsMitosisCount: number;
  checks: NotebookVerificationCheck[];
}

export interface OptimizerStatus {
  cleanThreshold: number;
  alphaOmegaDistillThreshold: number;
  mitosisWarningThreshold: number;
  mitosisHardThreshold: number;
  proSourceCap: number;
  isSweeping: boolean;
  lastSweepAt?: string;
  totalSweeps: number;
  totalAutonomousCleans: number;
  totalAlphaOmegaDistillations: number;
  totalCrystalsCompacted: number;
  pendingProposals: number;
  totalProposals: number;
  maxProposals: number;
}
