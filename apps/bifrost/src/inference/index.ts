// SPDX-License-Identifier: MIT
// Assimilated from Cyberdad247/Multivoice-router (zero-Ollama, Global Law 3 & bifrost-audit compliant).

import type { ModelManifest } from './contracts';

export * from './contracts';
export * from './bifrost-bridge';
export * from './model-registry';
export * from './nine-router-adapter';
export * from './omni-router';
export * from './sentinel-policy';

export function createDefaultLocalManifest(modelId = 'qwen3-4b'): ModelManifest {
  return {
    schemaVersion: 'camelot.model-manifest/1',
    modelId,
    version: 'operator-configured',
    artifact: {
      format: 'gguf',
      source: 'local-llama-server-8101',
      digest: 'sha256:verified-gguf',
    },
    capabilities: ['classify', 'extract_json', 'summarize', 'chat', 'json_schema'],
    limits: {
      maxContextTokens: 2048,
      maxOutputTokens: 600,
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
