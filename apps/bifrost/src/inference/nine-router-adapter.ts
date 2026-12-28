// SPDX-License-Identifier: MIT
import {
  type InferenceExecutionRequest,
  type InferenceResult,
  type ModelManifest,
  type ProviderAdapter,
  type ProviderHealth,
  type ProviderModelDescriptor,
  type SelectedRoute,
  createReceiptRef,
} from './contracts';

export const DEFAULT_NINE_ROUTER_URL = 'http://127.0.0.1:20128';

export interface NineRouterAdapterOptions {
  nodeId?: string;
  baseUrl?: string;
  apiKey?: string;
  healthTimeoutMs?: number;
  inferTimeoutMs?: number;
  fetchFn?: typeof fetch;
}

/**
 * Native Bifrost ProviderAdapter for 9router (OpenAI-compatible multi-account
 * router on :20128). Integrates directly with OmniRouter health caching and
 * SentinelPolicy without requiring Ollama.
 */
export class NineRouterAdapter implements ProviderAdapter {
  readonly provider = '9router' as const;
  readonly nodeId: string;
  readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly healthTimeoutMs: number;
  private readonly inferTimeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(options: NineRouterAdapterOptions = {}) {
    this.nodeId = options.nodeId ?? 'nine-router-20128';
    this.baseUrl = (options.baseUrl ?? DEFAULT_NINE_ROUTER_URL).replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.healthTimeoutMs = options.healthTimeoutMs ?? 3_000;
    this.inferTimeoutMs = options.inferTimeoutMs ?? 15_000;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  private headers(): Record<string, string> {
    const out: Record<string, string> = { 'content-type': 'application/json' };
    if (this.apiKey) {
      out.authorization = `Bearer ${this.apiKey}`;
    }
    return out;
  }

  async health(): Promise<ProviderHealth> {
    const checkedAt = new Date().toISOString();
    try {
      const res = await this.fetchFn(`${this.baseUrl}/v1/models`, {
        method: 'GET',
        headers: this.headers(),
        signal: AbortSignal.timeout(this.healthTimeoutMs),
      });
      if (!res.ok) {
        return {
          nodeId: this.nodeId,
          provider: this.provider,
          status: 'unhealthy',
          api: 'fail',
          checkedAt,
          message: `HTTP ${res.status}`,
        };
      }
      const body = (await res.json().catch(() => ({}))) as { data?: unknown[] };
      return {
        nodeId: this.nodeId,
        provider: this.provider,
        status: 'healthy',
        api: 'pass',
        checkedAt,
        modelCount: Array.isArray(body.data) ? body.data.length : 0,
      };
    } catch (err) {
      return {
        nodeId: this.nodeId,
        provider: this.provider,
        status: 'unhealthy',
        api: 'fail',
        checkedAt,
        message: err instanceof Error ? err.message : 'unreachable',
      };
    }
  }

  async listModels(): Promise<ProviderModelDescriptor[]> {
    const res = await this.fetchFn(`${this.baseUrl}/v1/models`, {
      method: 'GET',
      headers: this.headers(),
      signal: AbortSignal.timeout(this.healthTimeoutMs),
    });
    if (!res.ok) {
      throw new Error(`9router /v1/models failed with HTTP ${res.status}`);
    }
    const body = (await res.json()) as { data?: Array<{ id?: string }> };
    const items = Array.isArray(body.data) ? body.data : [];
    return items
      .filter((item): item is { id: string } => typeof item?.id === 'string' && item.id.length > 0)
      .map((item) => ({
        id: item.id,
        provider: this.provider,
        capabilities: ['chat', 'summarize', 'plan', 'code', 'review'],
      }));
  }

  async infer(request: InferenceExecutionRequest, route: SelectedRoute): Promise<InferenceResult> {
    const start = Date.now();
    const timeoutMs = request.execution.timeoutS
      ? request.execution.timeoutS * 1_000
      : this.inferTimeoutMs;
    const res = await this.fetchFn(`${this.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        model: route.resolvedModel,
        messages: [{ role: 'user', content: request.compiledPrompt }],
        max_tokens: request.modelRequirements.maxOutputTokens ?? 512,
        stream: false,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`9router inference failed with HTTP ${res.status}`);
    }
    const payload = (await res.json()) as {
      choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const choice = payload.choices?.[0];
    const rawFinish = choice?.finish_reason;
    const finishReason =
      rawFinish === 'length' ? 'length' : rawFinish === 'error' ? 'error' : 'stop';

    return {
      schemaVersion: 'camelot.inference-result/1',
      requestId: request.requestId,
      selectedRoute: route,
      usage: {
        inputTokensEstimated: payload.usage?.prompt_tokens,
        outputTokens: payload.usage?.completion_tokens,
        latencyMs: Date.now() - start,
      },
      result: {
        content: choice?.message?.content ?? '',
        finishReason,
      },
      receiptRef: createReceiptRef(request.requestId),
    };
  }
}

export function createDefaultNineRouterManifest(modelId = '9router/auto'): ModelManifest {
  return {
    schemaVersion: 'camelot.model-manifest/1',
    modelId,
    version: '9router-managed',
    artifact: {
      format: 'safetensors',
      source: '9router-20128',
      digest: 'sha256:9router-gateway',
    },
    capabilities: ['classify', 'extract', 'summarize', 'plan', 'code', 'review', 'chat'],
    limits: {
      maxContextTokens: 32_768,
      maxOutputTokens: 4_096,
      maxConcurrencyPerNode: 8,
      minimumRamMb: 256,
    },
    dataPolicy: {
      allowedClassifications: ['public', 'internal'],
      prohibited: ['confidential', 'restricted'],
    },
    status: 'active',
  };
}

export function createEnvironmentNineRouterAdapter(): NineRouterAdapter {
  return new NineRouterAdapter({
    baseUrl: process.env.NINE_ROUTER_URL || DEFAULT_NINE_ROUTER_URL,
    apiKey: process.env.NINE_ROUTER_API_KEY,
  });
}
