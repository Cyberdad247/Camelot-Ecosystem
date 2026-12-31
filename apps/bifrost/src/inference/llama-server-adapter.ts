// SPDX-License-Identifier: MIT
import type { ModelManifest } from './contracts';
import type { ModelRegistry } from './model-registry';
import { OpenAiCompatibleAdapter, type OpenAiCompatibleOptions } from './openai-compatible-adapter';

export const DEFAULT_LLAMA_MODEL = 'smollm3-3b';
const LOCAL_CAPABILITIES = ['classify', 'extract_json', 'summarize', 'chat', 'json_schema'];
const LOCAL_ALIASES = ['local.small.chat', 'local.small.classify', 'local.small.extract'];
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export interface LlamaServer {
  adapter: LlamaServerAdapter;
  modelId: string;
}

export type LlamaServerAdapterOptions = { baseUrl: string; apiKey: string } & Pick<
  OpenAiCompatibleOptions,
  'healthTimeoutMs' | 'inferTimeoutMs' | 'fetchFn'
>;

/**
 * ProviderAdapter for the llama-server that camelot-native-engine runs on this
 * computer. Local-only requests are sent here, so any other address is refused.
 */
export class LlamaServerAdapter extends OpenAiCompatibleAdapter {
  constructor(options: LlamaServerAdapterOptions) {
    const url = new URL(options.baseUrl);
    if (!LOOPBACK_HOSTS.has(url.hostname)) {
      throw new Error(`LLAMA_SERVER_URL must be on this computer, not ${url.hostname}.`);
    }
    super({
      inferTimeoutMs: 120_000,
      ...options,
      provider: 'llama_cpp',
      label: 'llama-server',
      nodeId: `llama-server-${url.port || '80'}`,
      capabilities: LOCAL_CAPABILITIES,
    });
  }
}

/** Reads LLAMA_SERVER_*. Undefined when no URL is set; a URL without a key is an error. */
export function createEnvironmentLlamaServer(
  env: Record<string, string | undefined> = process.env,
): LlamaServer | undefined {
  const baseUrl = env.LLAMA_SERVER_URL?.trim();
  if (!baseUrl) return undefined;
  const apiKey = env.LLAMA_SERVER_API_KEY?.trim();
  if (!apiKey) throw new Error('LLAMA_SERVER_URL is set but LLAMA_SERVER_API_KEY is not.');
  return {
    adapter: new LlamaServerAdapter({ baseUrl, apiKey }),
    modelId: env.LLAMA_SERVER_MODEL?.trim() || DEFAULT_LLAMA_MODEL,
  };
}

/** Make the local server the target of every local alias. */
export function registerLlamaServer(registry: ModelRegistry, server: LlamaServer): void {
  const { adapter, modelId } = server;
  registry.registerManifest(createDefaultLocalManifest(modelId));
  registry.registerNode({
    nodeId: adapter.nodeId,
    provider: adapter.provider,
    endpoint: adapter.baseUrl,
    modelIds: [modelId],
    role: 'inference',
    status: 'active',
    health: { status: 'unknown', api: 'unknown' },
  });
  for (const alias of LOCAL_ALIASES) {
    registry.registerAlias({
      alias,
      targets: [{ modelId, weight: 1, provider: adapter.provider }],
    });
  }
}

export function createDefaultLocalManifest(modelId = DEFAULT_LLAMA_MODEL): ModelManifest {
  return {
    schemaVersion: 'camelot.model-manifest/1',
    modelId,
    version: 'operator-configured',
    artifact: {
      format: 'gguf',
      source: 'local-llama-server-8101',
      digest: 'checked-by-camelot-native-engine',
    },
    capabilities: LOCAL_CAPABILITIES,
    limits: {
      maxContextTokens: 8192,
      maxOutputTokens: 2048,
      maxConcurrencyPerNode: 1,
      minimumRamMb: 4096,
    },
    dataPolicy: {
      allowedClassifications: ['public', 'internal'],
      prohibited: ['confidential', 'restricted'],
    },
    status: 'active',
  };
}
