// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import {
  BifrostBridge,
  type InferenceExecutionRequest,
  ModelRegistry,
  OmniRouter,
  type ProviderAdapter,
  createDefaultLocalManifest,
  createInferenceRequestId,
  createReceiptRef,
} from './index';

function makeRequest(
  overrides: Partial<InferenceExecutionRequest> = {},
): InferenceExecutionRequest {
  return {
    schemaVersion: 'camelot.inference-request/1',
    requestId: createInferenceRequestId(),
    intent: { class: 'chat', riskTier: 'low', dataClassification: 'internal' },
    modelRequirements: { localOnly: true },
    context: { packetRef: 'pkt://test', promptHash: 'sha256:abc123' },
    execution: { retryPolicy: 'none' },
    compiledPrompt: 'Summarize Camelot-OS Bifrost health.',
    ...overrides,
  };
}

describe('Assimilated Bifrost Inference Bridge & OmniRouter', () => {
  it('rejects unauthorized envelopes via timing-safe Bearer check', async () => {
    const registry = new ModelRegistry();
    const router = new OmniRouter({ registry, adapters: [] });
    const bridge = new BifrostBridge(router, () => 'secret-bridge-token');

    await expect(
      bridge.execute({ request: makeRequest(), authorization: 'Bearer wrong-token' }),
    ).rejects.toThrow('BIFROST_UNAUTHORIZED');
  });

  it('blocks restricted data classification at SentinelPolicy before routing', async () => {
    const registry = new ModelRegistry();
    const router = new OmniRouter({ registry, adapters: [] });
    const bridge = new BifrostBridge(router, () => 'secret-bridge-token');

    await expect(
      bridge.execute({
        request: makeRequest({
          intent: { class: 'chat', riskTier: 'high', dataClassification: 'restricted' },
        }),
        authorization: 'Bearer secret-bridge-token',
      }),
    ).rejects.toThrow('SENTINEL_BLOCKED');
  });

  it('routes healthy local llama_cpp candidate and returns receipt', async () => {
    const registry = new ModelRegistry();
    registry.registerManifest(createDefaultLocalManifest('qwen3-4b'));
    registry.registerAlias({
      alias: 'local.small.chat',
      targets: [{ modelId: 'qwen3-4b', weight: 1, provider: 'llama_cpp' }],
    });
    registry.registerNode({
      nodeId: 'vps-hub-8101',
      provider: 'llama_cpp',
      endpoint: 'http://127.0.0.1:8101',
      modelIds: ['qwen3-4b'],
      role: 'inference',
      status: 'active',
      health: { status: 'healthy', api: 'pass' },
    });

    const adapter: ProviderAdapter = {
      provider: 'llama_cpp',
      nodeId: 'vps-hub-8101',
      async health() {
        return {
          nodeId: 'vps-hub-8101',
          provider: 'llama_cpp',
          status: 'healthy',
          api: 'pass',
          checkedAt: new Date().toISOString(),
        };
      },
      async listModels() {
        return [{ id: 'qwen3-4b', provider: 'llama_cpp' }];
      },
      async infer(req, route) {
        return {
          schemaVersion: 'camelot.inference-result/1',
          requestId: req.requestId,
          selectedRoute: route,
          usage: { latencyMs: 12, outputTokens: 16 },
          result: { content: 'Bifrost nominal.', finishReason: 'stop' },
          receiptRef: createReceiptRef(req.requestId),
        };
      },
    };

    const router = new OmniRouter({ registry, adapters: [adapter] });
    const bridge = new BifrostBridge(router, () => 'secret-bridge-token');
    const report = await bridge.execute({
      request: makeRequest(),
      authorization: 'Bearer secret-bridge-token',
    });

    expect(report.result.result.content).toBe('Bifrost nominal.');
    expect(report.attempts).toHaveLength(1);
    expect(report.attempts[0].status).toBe('success');
  });

  it('caches healthy adapter probes within TTL and invalidates on inference failure', async () => {
    const registry = new ModelRegistry();
    registry.registerManifest(createDefaultLocalManifest('qwen3-4b'));
    registry.registerAlias({
      alias: 'local.small.chat',
      targets: [{ modelId: 'qwen3-4b', weight: 1, provider: 'llama_cpp' }],
    });
    registry.registerNode({
      nodeId: 'vps-hub-8101',
      provider: 'llama_cpp',
      endpoint: 'http://127.0.0.1:8101',
      modelIds: ['qwen3-4b'],
      role: 'inference',
      status: 'active',
      health: { status: 'healthy', api: 'pass' },
    });

    let healthCalls = 0;
    let shouldFailInfer = false;
    const adapter: ProviderAdapter = {
      provider: 'llama_cpp',
      nodeId: 'vps-hub-8101',
      async health() {
        healthCalls++;
        return {
          nodeId: 'vps-hub-8101',
          provider: 'llama_cpp',
          status: 'healthy',
          api: 'pass',
          checkedAt: new Date().toISOString(),
        };
      },
      async listModels() {
        return [{ id: 'qwen3-4b', provider: 'llama_cpp' }];
      },
      async infer(req, route) {
        if (shouldFailInfer) {
          throw new Error('simulated upstream timeout');
        }
        return {
          schemaVersion: 'camelot.inference-result/1',
          requestId: req.requestId,
          selectedRoute: route,
          usage: { latencyMs: 8, outputTokens: 12 },
          result: { content: 'Cached health ok.', finishReason: 'stop' },
          receiptRef: createReceiptRef(req.requestId),
        };
      },
    };

    let fakeNow = 1_000;
    const router = new OmniRouter({
      registry,
      adapters: [adapter],
      healthCacheTtlMs: 15_000,
      now: () => fakeNow,
    });

    await router.execute(makeRequest());
    fakeNow += 2_000;
    await router.execute(makeRequest());
    expect(healthCalls).toBe(1);

    // Inference failure must evict cached health so the next call re-probes.
    shouldFailInfer = true;
    await expect(router.execute(makeRequest())).rejects.toThrow('Inference failed');
    shouldFailInfer = false;
    await router.execute(makeRequest());
    expect(healthCalls).toBe(2);
  });
});
