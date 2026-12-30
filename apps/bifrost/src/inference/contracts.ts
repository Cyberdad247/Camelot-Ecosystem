// SPDX-License-Identifier: MIT
import crypto from 'node:crypto';

export type InferenceIntentClass =
  | 'classify'
  | 'extract'
  | 'summarize'
  | 'plan'
  | 'code'
  | 'review'
  | 'chat';

export type RiskTier = 'low' | 'medium' | 'high';
export type DataClassification = 'public' | 'internal' | 'confidential' | 'restricted';
export type ProviderId =
  | 'llama_cpp'
  | '9router'
  | 'openrouter'
  | 'vllm'
  | 'claude'
  | 'openai'
  | (string & {});
export type ModelStatus = 'admitted' | 'shadow' | 'canary' | 'active' | 'revoked';
export type NodeHealthStatus = 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
export type FinishReason = 'stop' | 'length' | 'error';

export interface InferenceRequest {
  schemaVersion: 'camelot.inference-request/1';
  requestId: string;
  taskId?: string;
  correlationId?: string;
  tenantId?: string;
  intent: {
    class: InferenceIntentClass;
    riskTier: RiskTier;
    dataClassification: DataClassification;
  };
  modelRequirements: {
    capability?: string[];
    minContextTokens?: number;
    maxOutputTokens?: number;
    localOnly?: boolean;
    providerAllowed?: ProviderId[];
  };
  context: {
    packetRef: string;
    tokenBudget?: number;
    promptHash: string;
  };
  execution: {
    stream?: boolean;
    timeoutS?: number;
    retryPolicy?: 'none' | 'one_alternate_endpoint';
    idempotencyKey?: string;
  };
  leaseRef?: string;
}

export interface InferenceExecutionRequest extends InferenceRequest {
  compiledPrompt: string;
}

export interface ModelManifest {
  schemaVersion: 'camelot.model-manifest/1';
  modelId: string;
  version: string;
  artifact: {
    format: 'gguf' | 'safetensors';
    source: string;
    digest: string;
  };
  capabilities: string[];
  limits: {
    maxContextTokens: number;
    maxOutputTokens: number;
    maxConcurrencyPerNode: number;
    minimumRamMb: number;
  };
  dataPolicy: {
    allowedClassifications: DataClassification[];
    prohibited: DataClassification[];
  };
  evaluation?: {
    benchmarkRef: string;
    minimumPassRate: number;
  };
  status: ModelStatus;
}

export interface ModelAliasTarget {
  modelId: string;
  weight: number;
  provider?: ProviderId;
}

export interface ModelAlias {
  alias: string;
  targets: ModelAliasTarget[];
}

export interface InferenceNode {
  nodeId: string;
  provider: ProviderId;
  endpoint: string;
  modelIds: string[];
  role: 'hub' | 'inference';
  status: 'active' | 'draining' | 'revoked';
  health: NodeHealthProjection;
}

export interface NodeHealthProjection {
  status: NodeHealthStatus;
  api: 'pass' | 'fail' | 'unknown';
  checkedAt?: string;
  lastSmokeTestAt?: string;
  ramTotalMb?: number;
  ramAvailableMb?: number;
  loadedModels?: number;
  queueDepth?: number;
}

export interface SelectedRoute {
  provider: ProviderId;
  nodeId: string;
  modelAlias: string;
  resolvedModel: string;
}

export interface InferenceUsage {
  inputTokensEstimated?: number;
  outputTokens?: number;
  latencyMs: number;
  queueMs?: number;
}

export interface InferenceResult {
  schemaVersion: 'camelot.inference-result/1';
  requestId: string;
  selectedRoute: SelectedRoute;
  usage: InferenceUsage;
  result: {
    content?: string;
    contentRef?: string;
    structuredOutputRef?: string;
    finishReason: FinishReason;
  };
  receiptRef: string;
}

export interface ProviderHealth {
  nodeId: string;
  provider: ProviderId;
  status: NodeHealthStatus;
  api: 'pass' | 'fail' | 'unknown';
  checkedAt: string;
  modelCount?: number;
  queueDepth?: number;
  message?: string;
}

export interface ProviderModelDescriptor {
  id: string;
  provider: ProviderId;
  capabilities?: string[];
}

export interface ProviderAdapter {
  readonly provider: ProviderId;
  readonly nodeId: string;
  health(): Promise<ProviderHealth>;
  listModels(): Promise<ProviderModelDescriptor[]>;
  infer(request: InferenceExecutionRequest, route: SelectedRoute): Promise<InferenceResult>;
}

export interface RegistrySnapshot {
  schemaVersion: 'camelot.inference-registry/1';
  exportedAt: string;
  manifests: ModelManifest[];
  aliases: ModelAlias[];
  nodes: InferenceNode[];
}

export function createInferenceRequestId(prefix = 'inf'): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
}

export function createReceiptRef(requestId: string): string {
  return `receipt://${requestId}/${Date.now()}`;
}
