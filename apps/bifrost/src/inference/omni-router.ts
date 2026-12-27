// SPDX-License-Identifier: MIT
import type {
  InferenceExecutionRequest,
  InferenceResult,
  ProviderAdapter,
  ProviderId,
  SelectedRoute,
} from './contracts';
import type { ModelRegistry } from './model-registry';
import {
  type SentinelPolicyBundle,
  createDefaultPolicyBundle,
  evaluateSentinelPolicy,
} from './sentinel-policy';

export interface OmniRouterOptions {
  registry: ModelRegistry;
  adapters: ProviderAdapter[];
  policy?: SentinelPolicyBundle;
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

  constructor(options: OmniRouterOptions) {
    this.registry = options.registry;
    this.adapters = new Map(
      options.adapters.map((adapter) => [`${adapter.provider}:${adapter.nodeId}`, adapter]),
    );
    this.policy = options.policy || createDefaultPolicyBundle();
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

        const adapter = this.adapters.get(`${route.provider}:${route.nodeId}`);
        if (!adapter) continue;

        const health = await adapter.health();
        this.registry.updateNodeHealth(route.nodeId, {
          status: health.status,
          api: health.api,
          checkedAt: health.checkedAt,
          queueDepth: health.queueDepth,
        });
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
