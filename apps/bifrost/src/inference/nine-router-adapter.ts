// SPDX-License-Identifier: MIT
import type { ModelManifest } from './contracts';
import { OpenAiCompatibleAdapter, type OpenAiCompatibleOptions } from './openai-compatible-adapter';

export const DEFAULT_NINE_ROUTER_URL = 'http://127.0.0.1:20128';

export type NineRouterAdapterOptions = Partial<
  Omit<OpenAiCompatibleOptions, 'provider' | 'label' | 'capabilities'>
>;

/**
 * Native Bifrost ProviderAdapter for 9router (OpenAI-compatible multi-account
 * router on :20128). Integrates directly with OmniRouter health caching and
 * SentinelPolicy without requiring Ollama.
 */
export class NineRouterAdapter extends OpenAiCompatibleAdapter {
  constructor(options: NineRouterAdapterOptions = {}) {
    super({
      ...options,
      provider: '9router',
      label: '9router',
      nodeId: options.nodeId ?? 'nine-router-20128',
      baseUrl: options.baseUrl ?? DEFAULT_NINE_ROUTER_URL,
      capabilities: ['chat', 'summarize', 'plan', 'code', 'review'],
    });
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
