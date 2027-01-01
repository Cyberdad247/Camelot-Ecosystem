// SPDX-License-Identifier: MIT
// WebMCP (navigator.modelContext) surface for Camelot-OS VMAX PWA Ecosystem Shell.
// Exposes typed, Anya-L7-gated tools to browser-attached agents with safe fallback.

import { evaluateInterfaceCommand } from './interfacePolicy';

export interface WebMcpToolDefinition {
  name: string;
  description: string;
  middleware: 'ANYA_OMEGA_L7_GATE';
  readOnly: boolean;
  execute: (args: Record<string, unknown>) => Promise<unknown>;
}

interface NavigatorModelContext {
  registerTool?: (tool: {
    name: string;
    description: string;
    execute: (args: Record<string, unknown>) => Promise<unknown>;
  }) => void;
}

export interface WebMcpRegistrationResult {
  supported: boolean;
  registeredCount: number;
  toolNames: string[];
}

export interface GatedWebMcpToolOptions {
  name: string;
  description: string;
  target: import('./interfaceContract').InterfaceCommandTarget;
  action: string;
  riskClass: import('./interfaceContract').InterfaceRiskClass;
  execute: (args: Record<string, unknown>) => Promise<unknown>;
}

/**
 * Wrap an executor with the Anya L7 policy gate. Read-only tools are marked as
 * such; mutating tools refuse before `execute` when policy returns DENY or HITL.
 */
export function createGatedWebMcpTool(options: GatedWebMcpToolOptions): WebMcpToolDefinition {
  return {
    name: options.name,
    description: options.description,
    middleware: 'ANYA_OMEGA_L7_GATE',
    readOnly: options.riskClass === 'read_only',
    execute: async (args) => {
      const { approvalToken: rawApprovalToken, ...payload } = args;
      const approvalToken = typeof rawApprovalToken === 'string' ? rawApprovalToken : undefined;
      const decision = evaluateInterfaceCommand({
        target: options.target,
        action: options.action,
        riskClass: options.riskClass,
        approvalToken,
        payload,
      });
      if (decision.decision !== 'ALLOW') {
        return {
          refused: true,
          decision: decision.decision,
          code: decision.code,
          reason: decision.reason,
        };
      }
      return options.execute(args);
    },
  };
}

export function registerCamelotWebMcpTools(
  tools: WebMcpToolDefinition[],
  nav?: { modelContext?: NavigatorModelContext },
): WebMcpRegistrationResult {
  const targetNav =
    nav ??
    (typeof navigator !== 'undefined'
      ? (navigator as { modelContext?: NavigatorModelContext })
      : undefined);
  const mc = targetNav?.modelContext;

  if (!mc || typeof mc.registerTool !== 'function') {
    return {
      supported: false,
      registeredCount: 0,
      toolNames: tools.map((t) => t.name),
    };
  }

  for (const tool of tools) {
    mc.registerTool({
      name: tool.name,
      description: `[${tool.middleware}] ${tool.description}`,
      execute: tool.execute,
    });
  }

  return {
    supported: true,
    registeredCount: tools.length,
    toolNames: tools.map((t) => t.name),
  };
}
