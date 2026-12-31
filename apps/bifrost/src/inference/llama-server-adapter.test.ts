// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import {
  type InferenceExecutionRequest,
  LlamaServerAdapter,
  NineRouterAdapter,
  createDefaultOmniRouter,
  createEnvironmentLlamaServer,
} from './index';

const LOCAL = 'http://127.0.0.1:8101';
const KEY = 'test-key';

interface Sent {
  url: string;
  authorization: string | null;
  body?: string;
}

/** Fake server that records every request it gets. */
function fakeServer(reply: string, isUp: () => boolean = () => true) {
  const sent: Sent[] = [];
  const fetchFn: typeof fetch = async (input, init) => {
    const url = String(input);
    const authorization = new Headers(init?.headers).get('authorization');
    sent.push({ url, authorization, body: init?.body?.toString() });
    if (!isUp()) return new Response('', { status: 503 });
    if (url.endsWith('/v1/models')) return Response.json({ data: [{ id: 'm' }] });
    return Response.json({ choices: [{ message: { content: reply }, finish_reason: 'stop' }] });
  };
  return { sent, fetchFn };
}

function makeRequest(
  requirements: InferenceExecutionRequest['modelRequirements'] = {},
  intent: InferenceExecutionRequest['intent']['class'] = 'chat',
): InferenceExecutionRequest {
  return {
    schemaVersion: 'camelot.inference-request/1',
    requestId: 'req-1',
    intent: { class: intent, riskTier: 'low', dataClassification: 'internal' },
    modelRequirements: requirements,
    context: { packetRef: 'pkt://test', promptHash: 'sha256:test' },
    execution: { retryPolicy: 'one_alternate_endpoint' },
    compiledPrompt: 'private words',
  };
}

function setup(localUp: () => boolean = () => true, now: () => number = Date.now) {
  const local = fakeServer('from this computer', localUp);
  const remote = fakeServer('from 9router');
  const adapter = new LlamaServerAdapter({ baseUrl: LOCAL, apiKey: KEY, fetchFn: local.fetchFn });
  const router = createDefaultOmniRouter({
    llamaServer: { adapter, modelId: 'smollm3-3b' },
    nineRouterAdapter: new NineRouterAdapter({ fetchFn: remote.fetchFn }),
    now,
  });
  return { local, remote, router };
}

describe('local llama-server', () => {
  it('answers chat before 9router and sends its key', async () => {
    const { local, remote, router } = setup();
    const { result } = await router.execute(makeRequest());
    expect(result.result.content).toBe('from this computer');
    expect(result.selectedRoute).toMatchObject({
      provider: 'llama_cpp',
      nodeId: 'llama-server-8101',
      resolvedModel: 'smollm3-3b',
    });
    expect(local.sent.every((s) => s.authorization === `Bearer ${KEY}`)).toBe(true);
    expect(remote.sent).toEqual([]);
  });

  it('leaves code to 9router', async () => {
    const { local, router } = setup();
    const { result } = await router.execute(makeRequest({}, 'code'));
    expect(result.selectedRoute.provider).toBe('9router');
    expect(local.sent).toEqual([]);
  });

  it('falls back to 9router when it is down, then recovers', async () => {
    let up = false;
    let now = 0;
    const { local, router } = setup(
      () => up,
      () => now,
    );
    const first = await router.execute(makeRequest());
    expect(first.result.selectedRoute.provider).toBe('9router');
    expect(first.attempts[0]).toMatchObject({ provider: 'llama_cpp', status: 'health_failed' });

    await router.execute(makeRequest());
    expect(local.sent).toHaveLength(1);

    up = true;
    now = 60_000;
    const later = await router.execute(makeRequest());
    expect(later.result.selectedRoute.provider).toBe('llama_cpp');
  });
});

describe('local-only requests', () => {
  it('never reach 9router, even when the local server is down', async () => {
    const { remote, router } = setup(() => false);
    await expect(router.execute(makeRequest({ localOnly: true }))).rejects.toThrow(
      'CAPACITY_UNAVAILABLE',
    );
    expect(remote.sent).toEqual([]);
  });

  it('never reach 9router when no local server is set up', async () => {
    const remote = fakeServer('from 9router');
    const router = createDefaultOmniRouter({
      nineRouterAdapter: new NineRouterAdapter({ fetchFn: remote.fetchFn }),
    });
    await expect(router.execute(makeRequest({ localOnly: true }))).rejects.toThrow(
      'CAPACITY_UNAVAILABLE',
    );
    expect(remote.sent).toEqual([]);
  });

  it('are refused when they ask for a remote provider', async () => {
    const { remote, router } = setup();
    await expect(
      router.execute(makeRequest({ localOnly: true, providerAllowed: ['9router'] })),
    ).rejects.toThrow('SENTINEL_BLOCKED');
    expect(remote.sent).toEqual([]);
  });
});

describe('createEnvironmentLlamaServer', () => {
  it('is off without a URL', () => {
    expect(createEnvironmentLlamaServer({})).toBeUndefined();
  });

  it('refuses a URL without a key', () => {
    expect(() => createEnvironmentLlamaServer({ LLAMA_SERVER_URL: LOCAL })).toThrow(
      'LLAMA_SERVER_API_KEY',
    );
  });

  it.each(['http://10.0.0.5:8101', 'https://models.example.com', 'http://127.0.0.1.evil.test'])(
    'refuses another computer: %s',
    (url) => {
      expect(() =>
        createEnvironmentLlamaServer({ LLAMA_SERVER_URL: url, LLAMA_SERVER_API_KEY: KEY }),
      ).toThrow('must be on this computer');
    },
  );

  it('reads the address, key and model', () => {
    const server = createEnvironmentLlamaServer({
      LLAMA_SERVER_URL: `${LOCAL}/`,
      LLAMA_SERVER_API_KEY: KEY,
      LLAMA_SERVER_MODEL: 'other',
    });
    expect(server?.modelId).toBe('other');
    expect(server?.adapter.baseUrl).toBe(LOCAL);
  });
});
