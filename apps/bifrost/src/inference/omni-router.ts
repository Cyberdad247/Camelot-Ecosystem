// SPDX-License-Identifier: MIT
import type {
  InferenceExecutionRequest,
  InferenceResult,
  ProviderAdapter,
  ProviderId,
  RegistrySnapshot,
  SelectedRoute,
} from './contracts';
import { type LlamaServer, registerLlamaServer } from './llama-server-adapter';
import { ModelRegistry } from './model-registry';
import {
  type NineRouterAdapter,
  createDefaultNineRouterManifest,
  createEnvironmentNineRouterAdapter,
} from './nine-router-adapter';
import {
  type SentinelPolicyBundle,
  createDefaultPolicyBundle,
  evaluateSentinelPolicy,
} from './sentinel-policy';

type AdapterHealthReport = Awaited<ReturnType<ProviderAdapter['health']>>;

export const DEFAULT_HEALTH_CACHE_TTL_MS = 15_000;

export interface OmniRouterOptions {
  registry: ModelRegistry;
  adapters: ProviderAdapter[];
  policy?: SentinelPolicyBundle;
  /** TTL in ms for cached adapter probes (avoids serial hot-path RTTs). */
  healthCacheTtlMs?: number;
  /** Clock override for deterministic testing. */
  now?: () => number;
}

export interface RouteExecutionReport {
  result: InferenceResult;
  attempts: Array<{
    provider: ProviderId;
    nodeId: string;
    model: string;
    status: 'success' | 'health_failed' | 'inference_failed';
  }>;
}

export class OmniRouter {
  private readonly registry: ModelRegistry;
  private readonly adapters: Map<string, ProviderAdapter>;
  private readonly policy: SentinelPolicyBundle;
  private readonly healthCacheTtlMs: number;
  private readonly now: () => number;
  private readonly healthCache = new Map<
    string,
    { report: AdapterHealthReport; cachedAt: number }
  >();

  constructor(options: OmniRouterOptions) {
    this.registry = options.registry;
    this.adapters = new Map(
      options.adapters.map((adapter) => [`${adapter.provider}:${adapter.nodeId}`, adapter]),
    );
    this.policy = options.policy || createDefaultPolicyBundle();
    this.healthCacheTtlMs = options.healthCacheTtlMs ?? DEFAULT_HEALTH_CACHE_TTL_MS;
    this.now = options.now ?? Date.now;
  }

  /** Clear cached health for one adapter (e.g., on failover) or all adapters. */
  invalidateHealth(adapterKey?: string): void {
    if (adapterKey) {
      this.healthCache.delete(adapterKey);
    } else {
      this.healthCache.clear();
    }
  }

  /** Export current ModelRegistry snapshot (manifests, aliases, nodes, health). */
  snapshot(): RegistrySnapshot {
    return this.registry.snapshot();
  }

  private async getHealth(
    adapterKey: string,
    adapter: ProviderAdapter,
  ): Promise<AdapterHealthReport> {
    const cached = this.healthCache.get(adapterKey);
    const now = this.now();
    if (cached && now - cached.cachedAt < this.healthCacheTtlMs) {
      return cached.report;
    }
    const report = await adapter.health();
    this.registry.updateNodeHealth(adapter.nodeId, {
      status: report.status,
      api: report.api,
      checkedAt: report.checkedAt,
      queueDepth: report.queueDepth,
    });
    // Failures are cached too, so an offline provider costs one probe per TTL, not one per request.
    this.healthCache.set(adapterKey, { report, cachedAt: now });
    return report;
  }

  async execute(request: InferenceExecutionRequest): Promise<RouteExecutionReport> {
    const decision = evaluateSentinelPolicy(request, this.policy);
    if (!decision.allowed) throw new Error(`SENTINEL_BLOCKED: ${decision.reason}`);

    const attempts: RouteExecutionReport['attempts'] = [];
    const attemptedRoutes = new Set<string>();

    for (const alias of decision.aliases) {
      let candidates: ReturnType<ModelRegistry['resolveCandidates']>;
      try {
        candidates = this.registry
          .resolveCandidates(
            alias,
            decision.providerAllowed.length ? decision.providerAllowed : undefined,
          )
          .filter((candidate) => this.isCandidateAllowed(candidate.manifest, request));
      } catch {
        continue;
      }

      for (const candidate of candidates) {
        const route: SelectedRoute = {
          provider: candidate.node.provider,
          nodeId: candidate.node.nodeId,
          modelAlias: alias,
          resolvedModel: candidate.manifest.modelId,
        };
        const routeKey = `${route.provider}:${route.nodeId}:${route.resolvedModel}`;
        if (attemptedRoutes.has(routeKey)) continue;
        attemptedRoutes.add(routeKey);

        const adapterKey = `${route.provider}:${route.nodeId}`;
        const adapter = this.adapters.get(adapterKey);
        if (!adapter) continue;

        const health = await this.getHealth(adapterKey, adapter);
        if (health.api !== 'pass' || health.status === 'unhealthy') {
          attempts.push({
            provider: route.provider,
            nodeId: route.nodeId,
            model: route.resolvedModel,
            status: 'health_failed',
          });
          continue;
        }

        try {
          const result = await adapter.infer(request, route);
          attempts.push({
            provider: route.provider,
            nodeId: route.nodeId,
            model: route.resolvedModel,
            status: 'success',
          });
          return { result, attempts };
        } catch {
          // Immediately evict cached health so subsequent calls re-probe or fail over.
          this.invalidateHealth(adapterKey);
          attempts.push({
            provider: route.provider,
            nodeId: route.nodeId,
            model: route.resolvedModel,
            status: 'inference_failed',
          });
          if (request.execution.retryPolicy !== 'one_alternate_endpoint') {
            throw new Error(`Inference failed at ${route.provider}/${route.nodeId}.`);
          }
        }
      }
    }

    throw new Error(
      `CAPACITY_UNAVAILABLE: no healthy admitted model satisfies ${request.intent.class}.`,
    );
  }

  private isCandidateAllowed(
    manifest: {
      capabilities: string[];
      limits: { maxContextTokens: number; maxOutputTokens: number };
      dataPolicy: { allowedClassifications: string[]; prohibited: string[] };
    },
    request: InferenceExecutionRequest,
  ): boolean {
    const requiredCapabilities = request.modelRequirements.capability || [];
    const hasCapabilities = requiredCapabilities.every((capability) =>
      manifest.capabilities.includes(capability),
    );
    const dataAllowed =
      manifest.dataPolicy.allowedClassifications.includes(request.intent.dataClassification) &&
      !manifest.dataPolicy.prohibited.includes(request.intent.dataClassification);
    const contextAllowed =
      !request.modelRequirements.minContextTokens ||
      manifest.limits.maxContextTokens >= request.modelRequirements.minContextTokens;
    const outputAllowed =
      !request.modelRequirements.maxOutputTokens ||
      manifest.limits.maxOutputTokens >= request.modelRequirements.maxOutputTokens;
    return hasCapabilities && dataAllowed && contextAllowed && outputAllowed;
  }
}

export const DEFAULT_NINE_ROUTER_ALIASES: readonly string[] = [
  'remote.approved',
  'remote.low_cost',
  'remote.structured',
  'code.primary',
  'code.review',
  'local.small.chat',
  'local.small.classify',
  'local.small.extract',
] as const;

/**
 * Register a 9router ProviderAdapter into a ModelRegistry across all canonical
 * SentinelPolicy aliases, preserving any existing targets (e.g. local llama_cpp)
 * as higher-priority entries.
 */
export function registerNineRouter(
  registry: ModelRegistry,
  adapter: NineRouterAdapter,
  modelIds: string[] = ['9router/auto', 'hermes-3-llama-3.1-8b'],
): void {
  const uniqueModels = Array.from(new Set(modelIds.filter(Boolean)));
  const primaryModel = uniqueModels[0] ?? '9router/auto';

  for (const modelId of uniqueModels) {
    if (!registry.getManifest(modelId)) {
      registry.registerManifest(createDefaultNineRouterManifest(modelId));
    }
  }

  registry.registerNode({
    nodeId: adapter.nodeId,
    provider: adapter.provider,
    endpoint: adapter.baseUrl,
    modelIds: uniqueModels,
    role: 'inference',
    status: 'active',
    health: { status: 'unknown', api: 'unknown' },
  });

  for (const aliasName of DEFAULT_NINE_ROUTER_ALIASES) {
    let existingTargets: Array<{ modelId: string; weight: number; provider?: ProviderId }> = [];
    try {
      existingTargets = registry.resolveAlias(aliasName).targets;
    } catch {
      existingTargets = [];
    }
    const alreadyWired = existingTargets.some(
      (t) => t.provider === adapter.provider && t.modelId === primaryModel,
    );
    if (!alreadyWired) {
      registry.registerAlias({
        alias: aliasName,
        targets: [
          ...existingTargets,
          { modelId: primaryModel, weight: 1, provider: adapter.provider },
        ],
      });
    }
  }
}

export interface DefaultOmniRouterOptions {
  registry?: ModelRegistry;
  nineRouterAdapter?: NineRouterAdapter;
  /** Local model server. Registered first, so local aliases prefer it over 9router. */
  llamaServer?: LlamaServer;
  extraAdapters?: ProviderAdapter[];
  policy?: SentinelPolicyBundle;
  healthCacheTtlMs?: number;
  now?: () => number;
}

/**
 * Construct a production-ready OmniRouter with 9router natively registered
 * across all SentinelPolicy intent aliases (chat, classify, extract, summarize,
 * plan, code, review).
 */
export function createDefaultOmniRouter(options: DefaultOmniRouterOptions = {}): OmniRouter {
  const registry = options.registry ?? new ModelRegistry();
  const nineRouter = options.nineRouterAdapter ?? createEnvironmentNineRouterAdapter();
  if (options.llamaServer) registerLlamaServer(registry, options.llamaServer);
  registerNineRouter(registry, nineRouter);
  const local = options.llamaServer ? [options.llamaServer.adapter] : [];

  return new OmniRouter({
    registry,
    adapters: [...local, nineRouter, ...(options.extraAdapters ?? [])],
    policy: options.policy,
    healthCacheTtlMs: options.healthCacheTtlMs,
    now: options.now,
  });
}
