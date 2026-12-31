// SPDX-License-Identifier: MIT
import {
  type InferenceExecutionRequest,
  type InferenceResult,
  type ProviderAdapter,
  type ProviderHealth,
  type ProviderId,
  type ProviderModelDescriptor,
  type SelectedRoute,
  createReceiptRef,
} from './contracts';

export interface OpenAiCompatibleOptions {
  provider: ProviderId;
  /** Name used in error messages. */
  label: string;
  nodeId: string;
  baseUrl: string;
  capabilities: string[];
  apiKey?: string;
  healthTimeoutMs?: number;
  inferTimeoutMs?: number;
  fetchFn?: typeof fetch;
}

/** Bifrost ProviderAdapter for any server with OpenAI-style /v1 endpoints. */
export class OpenAiCompatibleAdapter implements ProviderAdapter {
  readonly provider: ProviderId;
  readonly nodeId: string;
  readonly baseUrl: string;
  private readonly label: string;
  private readonly capabilities: string[];
  private readonly apiKey?: string;
  private readonly healthTimeoutMs: number;
  private readonly inferTimeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(options: OpenAiCompatibleOptions) {
    this.provider = options.provider;
    this.nodeId = options.nodeId;
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.label = options.label;
    this.capabilities = options.capabilities;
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
      throw new Error(`${this.label} /v1/models failed with HTTP ${res.status}`);
    }
    const body = (await res.json()) as { data?: Array<{ id?: string }> };
    const items = Array.isArray(body.data) ? body.data : [];
    return items
      .filter((item): item is { id: string } => typeof item?.id === 'string' && item.id.length > 0)
      .map((item) => ({
        id: item.id,
        provider: this.provider,
        capabilities: this.capabilities,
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
      throw new Error(`${this.label} inference failed with HTTP ${res.status}`);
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
