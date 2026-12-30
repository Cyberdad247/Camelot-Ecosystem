// SPDX-License-Identifier: MIT
import crypto from 'node:crypto';
import type { InferenceExecutionRequest, InferenceResult } from './contracts';
import type { OmniRouter, RouteExecutionReport } from './omni-router';

export interface BifrostExecutionEnvelope {
  request: InferenceExecutionRequest;
  authorization?: string;
}

export class BifrostBridge {
  constructor(
    private readonly router: OmniRouter,
    private readonly expectedToken?: () => string | undefined,
  ) {}

  async execute(envelope: BifrostExecutionEnvelope): Promise<RouteExecutionReport> {
    this.assertAuthorized(envelope.authorization);
    this.assertRequest(envelope.request);
    return this.router.execute(envelope.request);
  }

  private assertAuthorized(authorization?: string): void {
    const configuredToken = this.expectedToken?.();
    if (!configuredToken) {
      throw new Error('BIFROST_AUTH_REQUIRED: bridge credential is not configured.');
    }
    const suppliedToken = authorization?.replace(/^Bearer\s+/i, '');
    if (!suppliedToken || suppliedToken.length !== configuredToken.length) {
      throw new Error('BIFROST_UNAUTHORIZED: invalid bridge credential.');
    }
    const valid = crypto.timingSafeEqual(Buffer.from(suppliedToken), Buffer.from(configuredToken));
    if (!valid) throw new Error('BIFROST_UNAUTHORIZED: invalid bridge credential.');
  }

  private assertRequest(request: InferenceExecutionRequest): void {
    if (request.schemaVersion !== 'camelot.inference-request/1') {
      throw new Error('BIFROST_INVALID_REQUEST: unsupported schema.');
    }
    if (!request.requestId || !request.context?.packetRef || !request.context?.promptHash) {
      throw new Error(
        'BIFROST_INVALID_REQUEST: request identity and context references are required.',
      );
    }
    if (!request.compiledPrompt || request.compiledPrompt.length > 1_000_000) {
      throw new Error(
        'BIFROST_INVALID_REQUEST: compiled prompt is empty or exceeds the request limit.',
      );
    }
  }
}

export function createEnvironmentBifrostBridge(router: OmniRouter): BifrostBridge {
  return new BifrostBridge(router, () => process.env.INFERENCE_BRIDGE_TOKEN);
}

export type { InferenceResult };
