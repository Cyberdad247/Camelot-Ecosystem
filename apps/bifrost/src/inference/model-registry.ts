// SPDX-License-Identifier: MIT
import type {
  InferenceNode,
  ModelAlias,
  ModelManifest,
  NodeHealthProjection,
  ProviderId,
  RegistrySnapshot,
} from './contracts';

export class ModelRegistry {
  private readonly manifests = new Map<string, ModelManifest>();
  private readonly aliases = new Map<string, ModelAlias>();
  private readonly nodes = new Map<string, InferenceNode>();

  registerManifest(manifest: ModelManifest): void {
    this.manifests.set(manifest.modelId, structuredClone(manifest));
  }

  registerAlias(alias: ModelAlias): void {
    if (alias.targets.length === 0) throw new Error(`Model alias ${alias.alias} has no targets.`);
    if (alias.targets.some((target) => target.weight <= 0)) {
      throw new Error(`Model alias ${alias.alias} contains a non-positive target weight.`);
    }
    this.aliases.set(alias.alias, structuredClone(alias));
  }

  registerNode(node: InferenceNode): void {
    this.nodes.set(node.nodeId, structuredClone(node));
  }

  updateNodeHealth(nodeId: string, health: NodeHealthProjection): void {
    const node = this.nodes.get(nodeId);
    if (!node) throw new Error(`Unknown inference node: ${nodeId}`);
    node.health = structuredClone(health);
  }

  getManifest(modelId: string): ModelManifest | undefined {
    const manifest = this.manifests.get(modelId);
    return manifest ? structuredClone(manifest) : undefined;
  }

  getNode(nodeId: string): InferenceNode | undefined {
    const node = this.nodes.get(nodeId);
    return node ? structuredClone(node) : undefined;
  }

  resolveAlias(aliasName: string): ModelAlias {
    const alias = this.aliases.get(aliasName);
    if (!alias) throw new Error(`Unknown model alias: ${aliasName}`);
    return structuredClone(alias);
  }

  /** Nodes that could serve an alias. Health is the router's check, so a node can recover. */
  resolveCandidates(
    aliasName: string,
    providerAllowed?: ProviderId[],
  ): Array<{
    node: InferenceNode;
    manifest: ModelManifest;
    weight: number;
  }> {
    const alias = this.resolveAlias(aliasName);
    const candidates: Array<{ node: InferenceNode; manifest: ModelManifest; weight: number }> = [];

    for (const target of alias.targets) {
      const manifest = this.manifests.get(target.modelId);
      if (!manifest || !['admitted', 'active', 'canary'].includes(manifest.status)) continue;
      for (const node of this.nodes.values()) {
        if (node.role !== 'inference' || node.status !== 'active') continue;
        if (!node.modelIds.includes(manifest.modelId)) continue;
        if (target.provider && node.provider !== target.provider) continue;
        if (providerAllowed && !providerAllowed.includes(node.provider)) continue;
        candidates.push({
          node: structuredClone(node),
          manifest: structuredClone(manifest),
          weight: target.weight,
        });
      }
    }

    return candidates;
  }

  snapshot(): RegistrySnapshot {
    return {
      schemaVersion: 'camelot.inference-registry/1',
      exportedAt: new Date().toISOString(),
      manifests: Array.from(this.manifests.values()).map((item) => structuredClone(item)),
      aliases: Array.from(this.aliases.values()).map((item) => structuredClone(item)),
      nodes: Array.from(this.nodes.values()).map((item) => structuredClone(item)),
    };
  }
}

export function createEmptyRegistry(): ModelRegistry {
  return new ModelRegistry();
}
