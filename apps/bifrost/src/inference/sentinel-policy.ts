// SPDX-License-Identifier: MIT
import type {
  DataClassification,
  InferenceIntentClass,
  InferenceRequest,
  ProviderId,
} from './contracts';

export interface RoutePolicyRule {
  preferredAliases: string[];
  fallbackAliases: string[];
  localOnly?: boolean;
  prohibitedProviders?: ProviderId[];
  allowedClassifications?: DataClassification[];
}

export interface SentinelPolicyBundle {
  schemaVersion: 'camelot.sentinel-policy/1';
  revision: string;
  rules: Record<InferenceIntentClass, RoutePolicyRule>;
}

export interface PolicyDecision {
  allowed: boolean;
  localOnly: boolean;
  providerAllowed: ProviderId[];
  aliases: string[];
  reason: string;
}

const DEFAULT_RULES: Record<InferenceIntentClass, RoutePolicyRule> = {
  classify: {
    preferredAliases: ['local.small.classify'],
    fallbackAliases: ['remote.low_cost'],
    allowedClassifications: ['public', 'internal'],
  },
  extract: {
    preferredAliases: ['local.small.extract'],
    fallbackAliases: ['remote.structured'],
    allowedClassifications: ['public', 'internal'],
  },
  summarize: {
    preferredAliases: ['local.small.extract'],
    fallbackAliases: ['remote.approved'],
    allowedClassifications: ['public', 'internal', 'confidential'],
  },
  plan: {
    preferredAliases: ['local.small.extract'],
    fallbackAliases: ['remote.approved'],
    allowedClassifications: ['public', 'internal'],
  },
  code: {
    preferredAliases: ['code.primary'],
    fallbackAliases: ['code.review'],
    prohibitedProviders: ['llama_cpp', 'vllm'],
  },
  review: {
    preferredAliases: ['code.review'],
    fallbackAliases: ['code.primary'],
    prohibitedProviders: ['llama_cpp', 'vllm'],
  },
  chat: {
    preferredAliases: ['local.small.chat'],
    fallbackAliases: ['remote.approved'],
    allowedClassifications: ['public', 'internal'],
  },
};

export function createDefaultPolicyBundle(revision = 'local-default'): SentinelPolicyBundle {
  return {
    schemaVersion: 'camelot.sentinel-policy/1',
    revision,
    rules: structuredClone(DEFAULT_RULES),
  };
}

export function evaluateSentinelPolicy(
  request: InferenceRequest,
  bundle = createDefaultPolicyBundle(),
): PolicyDecision {
  const rule = bundle.rules[request.intent.class];
  if (!rule) {
    return {
      allowed: false,
      localOnly: false,
      providerAllowed: [],
      aliases: [],
      reason: `No policy rule for intent class ${request.intent.class}.`,
    };
  }

  const localOnly = Boolean(
    request.modelRequirements.localOnly || process.env.CAMELOT_LOCAL_ONLY === '1' || rule.localOnly,
  );
  const allowedClassifications = rule.allowedClassifications;
  if (
    allowedClassifications &&
    !allowedClassifications.includes(request.intent.dataClassification)
  ) {
    return {
      allowed: false,
      localOnly,
      providerAllowed: [],
      aliases: [],
      reason: `Data classification ${request.intent.dataClassification} is not permitted for ${request.intent.class}.`,
    };
  }

  const requestedProviders = request.modelRequirements.providerAllowed || [];
  const providerAllowed = requestedProviders.filter(
    (provider) => !rule.prohibitedProviders?.includes(provider),
  );
  if (requestedProviders.length > 0 && providerAllowed.length === 0) {
    return {
      allowed: false,
      localOnly,
      providerAllowed: [],
      aliases: [],
      reason: 'Requested providers are prohibited by Sentinel policy.',
    };
  }

  if (localOnly && rule.prohibitedProviders?.includes('llama_cpp')) {
    return {
      allowed: false,
      localOnly: true,
      providerAllowed: [],
      aliases: [],
      reason: `Local-only execution is prohibited for ${request.intent.class}.`,
    };
  }

  const aliases = localOnly
    ? rule.preferredAliases
    : [...rule.preferredAliases, ...rule.fallbackAliases];

  return {
    allowed: true,
    localOnly,
    providerAllowed,
    aliases,
    reason: localOnly ? 'Local-only policy admitted.' : 'Policy admitted with approved fallbacks.',
  };
}
