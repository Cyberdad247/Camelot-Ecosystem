// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import {
  type InferenceExecutionRequest,
  ModelRegistry,
  NineRouterAdapter,
  OmniRouter,
  createDefaultNineRouterManifest,
  createDefaultOmniRouter,
  createInferenceRequestId,
} from './index';

function makeRequest(): InferenceExecutionRequest {
  return {
    schemaVersion: 'camelot.inference-request/1',
    requestId: createInferenceRequestId('9r'),
    intent: { class: 'chat', riskTier: 'low', dataClassification: 'internal' },
    modelRequirements: { providerAllowed: ['9router'] },
    context: { packetRef: 'pkt://9router-test', promptHash: 'sha256:9router' },
    execution: { retryPolicy: 'none' },
    compiledPrompt: 'Verify 9router link to Bifrost.',
  };
}

describe('NineRouterAdapter & OmniRouter integration', () => {
  it('reports healthy status and lists OpenAI-compatible models', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [{ id: '9router/auto' }, { id: 'hermes-3-llama-3.1-8b' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    };

    const adapter = new NineRouterAdapter({
      baseUrl: 'http://127.0.0.1:20128',
      fetchFn: mockFetch,
    });
    const health = await adapter.health();
    expect(health.status).toBe('healthy');
    expect(health.api).toBe('pass');
    expect(health.modelCount).toBe(2);

    const models = await adapter.listModels();
    expect(models.map((m) => m.id)).toEqual(['9router/auto', 'hermes-3-llama-3.1-8b']);
  });

  it('reports unhealthy cleanly when 9router is unreachable', async () => {
    const failingFetch: typeof fetch = async () => {
      throw new Error('ECONNREFUSED 127.0.0.1:20128');
    };
    const adapter = new NineRouterAdapter({ fetchFn: failingFetch });
    const health = await adapter.health();
    expect(health.status).toBe('unhealthy');
    expect(health.api).toBe('fail');
    expect(health.message).toContain('ECONNREFUSED');
  });

  it('routes inference through OmniRouter -> NineRouterAdapter and returns receipt', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/v1/models')) {
        return new Response(JSON.stringify({ data: [{ id: '9router/auto' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/v1/chat/completions')) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '9router live on Bifrost.' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 14, completion_tokens: 8 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    };

    const registry = new ModelRegistry();
    registry.registerManifest(createDefaultNineRouterManifest('9router/auto'));
    registry.registerAlias({
      alias: 'local.small.chat',
      targets: [{ modelId: '9router/auto', weight: 1, provider: '9router' }],
    });
    registry.registerNode({
      nodeId: 'nine-router-20128',
      provider: '9router',
      endpoint: 'http://127.0.0.1:20128',
      modelIds: ['9router/auto'],
      role: 'inference',
      status: 'active',
      health: { status: 'healthy', api: 'pass' },
    });

    const adapter = new NineRouterAdapter({ fetchFn: mockFetch });
    const router = new OmniRouter({ registry, adapters: [adapter] });
    const report = await router.execute(makeRequest());

    expect(report.result.result.content).toBe('9router live on Bifrost.');
    expect(report.result.selectedRoute.provider).toBe('9router');
    expect(report.result.usage.outputTokens).toBe(8);
    expect(report.attempts[0].status).toBe('success');
  });

  it('createDefaultOmniRouter auto-wires 9router for code, review, and chat intents', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/v1/models')) {
        return new Response(JSON.stringify({ data: [{ id: '9router/auto' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/v1/chat/completions')) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'code ok via 9router' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 6 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    };

    const router = createDefaultOmniRouter({
      nineRouterAdapter: new NineRouterAdapter({ fetchFn: mockFetch }),
    });
    const snap = router.snapshot();
    expect(snap.nodes.some((n) => n.provider === '9router')).toBe(true);
    expect(snap.aliases.some((a) => a.alias === 'code.primary')).toBe(true);

    const codeReq: InferenceExecutionRequest = {
      ...makeRequest(),
      intent: { class: 'code', riskTier: 'medium', dataClassification: 'internal' },
      modelRequirements: {},
    };
    const report = await router.execute(codeReq);
    expect(report.result.selectedRoute.provider).toBe('9router');
    expect(report.result.selectedRoute.modelAlias).toBe('code.primary');
    expect(report.result.result.content).toBe('code ok via 9router');
  });
});
