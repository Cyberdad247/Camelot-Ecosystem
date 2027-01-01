// SPDX-License-Identifier: MIT
// Anya L7 policy matrix for the Cybertronia interface node (T50).
// Pure functions only: no network, no filesystem, no logging of payload values.

import type {
  InterfaceCommandDecision,
  InterfaceCommandRequest,
  InterfaceCommandTarget,
  InterfaceRiskClass,
} from './interfaceContract';

const SECRET_KEY_PATTERN = /(secret|token|key|password)/i;
const SECRET_VALUE_PATTERN =
  /(-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{8,}|\bghp_[A-Za-z0-9]{12,}|\bAKIA[0-9A-Z]{16}\b)/;
const DENIED_ACTION_PATTERN =
  /(paid.?cloud|auto[_\-]?deploy|auto[_\-]?merge|force[_\-]?push|main[_\-]?write|direct[_\-]?main|secret[_\-]?export|policy[_\-]?admin|lease[_\-]?issue)/i;

const ALLOWLISTS: Record<InterfaceCommandTarget, Record<InterfaceRiskClass, readonly string[]>> = {
  cybertronia: {
    read_only: ['health.check', 'mesh.probe', 'cloudbrain.status', 'browser.capture'],
    low: ['cloudbrain.sync', 'panel.refresh'],
    high: ['service.restart'],
    destructive: ['cache.clear'],
  },
  'laptop-server': {
    read_only: ['health.check', 'status.read', 'mcp.ping'],
    low: ['voice.route'],
    high: ['service.restart'],
    destructive: [],
  },
  'edge-command-center': {
    read_only: ['health.check', 'status.read'],
    low: ['notify.send', 'voice.speak', 'command.queue'],
    high: ['device.reboot', 'uplink.restart'],
    destructive: [],
  },
};

const VALID_TARGETS: readonly InterfaceCommandTarget[] = [
  'cybertronia',
  'laptop-server',
  'edge-command-center',
];

const VALID_RISK_CLASSES: readonly InterfaceRiskClass[] = [
  'read_only',
  'low',
  'high',
  'destructive',
];

function hasSecretLikeValue(value: unknown, depth = 0): boolean {
  if (depth > 8) return true;
  if (typeof value === 'string') {
    return SECRET_VALUE_PATTERN.test(value);
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasSecretLikeValue(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_PATTERN.test(key)) return true;
      if (hasSecretLikeValue(nested, depth + 1)) return true;
    }
  }
  return false;
}

export function isAllowlistedAction(
  target: InterfaceCommandTarget,
  action: string,
  riskClass: InterfaceRiskClass,
): boolean {
  if (!VALID_TARGETS.includes(target) || !VALID_RISK_CLASSES.includes(riskClass)) return false;
  if (!action || action.length > 64) return false;
  return ALLOWLISTS[target][riskClass].includes(action);
}

export function evaluateInterfaceCommand(
  request: InterfaceCommandRequest,
): InterfaceCommandDecision {
  if (!VALID_TARGETS.includes(request.target)) {
    return { decision: 'DENY', reason: 'Unknown command target.', code: 'DENIED_POLICY' };
  }
  if (!VALID_RISK_CLASSES.includes(request.riskClass)) {
    return { decision: 'DENY', reason: 'Unknown risk class.', code: 'DENIED_POLICY' };
  }
  if (typeof request.action !== 'string' || request.action.length === 0) {
    return { decision: 'DENY', reason: 'Action is required.', code: 'DENIED_UNKNOWN_ACTION' };
  }
  if (DENIED_ACTION_PATTERN.test(request.action)) {
    return {
      decision: 'DENY',
      reason: 'Action is forbidden by Anya L7 policy.',
      code: 'DENIED_POLICY',
    };
  }
  if (hasSecretLikeValue(request.payload)) {
    return {
      decision: 'DENY',
      reason: 'Payload contains secret-like keys or values.',
      code: 'DENIED_SECRET',
    };
  }
  if (!isAllowlistedAction(request.target, request.action, request.riskClass)) {
    return {
      decision: 'DENY',
      reason: 'Action is not in the target allowlist for this risk class.',
      code: 'DENIED_UNKNOWN_ACTION',
    };
  }
  if (request.riskClass === 'high' || request.riskClass === 'destructive') {
    const token = typeof request.approvalToken === 'string' ? request.approvalToken.trim() : '';
    if (!token) {
      return {
        decision: 'HITL',
        reason: 'Human approval is required for this risk class.',
        code: 'HITL_REQUIRED',
      };
    }
  }
  return { decision: 'ALLOW', reason: 'Action allowed by Anya L7 policy.', code: 'ALLOWED' };
}

export function getInterfaceAllowlist(
  target: InterfaceCommandTarget,
): Record<InterfaceRiskClass, readonly string[]> {
  return ALLOWLISTS[target];
}
