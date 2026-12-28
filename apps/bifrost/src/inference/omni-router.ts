// SPDX-License-Identifier: MIT
import type {
  InferenceExecutionRequest,
  InferenceResult,
  ProviderAdapter,
  ProviderId,
  SelectedRoute,
} from './contracts';

type AdapterHealthReport = Awaited<ReturnType<ProviderAdapter['health']>>;
import type { ModelRegistry } from './model-registry';
import {
  type SentinelPolicyBundle,
  createDefaultPolicyBundle,
  evaluateSentinelPolicy,
} from './sentinel-policy';

export const DEFAULT_HEALTH_CACHE_TTL_MS = 15_000;

export interface OmniRouterOptions {
  registry: ModelRegistry;
  adapters: ProviderAdapter[];
  policy?: SentinelPolicyBundle;
  /** TTL in ms for cached healthy adapter probes (avoids serial hot-path RTTs). */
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
    if (report.api === 'pass' && report.status !== 'unhealthy') {
      this.healthCache.set(adapterKey, { report, cachedAt: now });
    } else {
      this.healthCache.delete(adapterKey);
    }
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
