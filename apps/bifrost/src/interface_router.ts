// SPDX-License-Identifier: MIT
// Bifrost interface router (T40): /v1/interface/* for the Cybertronia interface node.
// Read routes are loopback/tailnet-only. Command and sync routes require the
// operator token when configured and always revalidate Anya L7 policy.

import { randomUUID } from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import { type Request, type RequestHandler, Router } from 'express';
import type {
  CloudBrainPort,
  InterfaceCommandRequest,
  InterfaceCommandTarget,
  InterfaceHealth,
  InterfaceNodeStatus,
  InterfacePeer,
  InterfaceRiskClass,
  InterfaceServiceStatus,
} from './interface_types';
import { INTERFACE_SCHEMA_VERSION } from './interface_types';

const SECRET_KEY_PATTERN = /(secret|token|key|password)/i;
const SECRET_VALUE_PATTERN =
  /(-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{8,}|\bghp_[A-Za-z0-9]{12,}|\bAKIA[0-9A-Z]{16}\b)/;
const DENIED_ACTION_PATTERN =
  /(paid.?cloud|auto[_\-]?deploy|auto[_\-]?merge|force[_\-]?push|main[_\-]?write|direct[_\-]?main|secret[_\-]?export|policy[_\-]?admin|lease[_\-]?issue)/i;
const MAX_PAYLOAD_BYTES = 16 * 1024;

type AllowedTarget = InterfaceCommandTarget;

const ALLOWLISTS: Record<AllowedTarget, Record<InterfaceRiskClass, readonly string[]>> = {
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

const VALID_TARGETS: readonly AllowedTarget[] = [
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

export interface EnqueueInput {
  target: AllowedTarget;
  action: string;
  riskClass: InterfaceRiskClass;
  payload?: Record<string, unknown>;
}

export interface EnqueueResult {
  accepted: boolean;
  event?: { id: string; createdAt: string };
  code?: string;
  message?: string;
}

export interface InterfaceRouterOptions {
  cloudbrain: CloudBrainPort;
  requireOperator?: RequestHandler;
  enqueue?: (input: EnqueueInput) => EnqueueResult;
  enqueueSync?: (reason: string) => EnqueueResult;
  getServices?: () => Promise<InterfaceServiceStatus[]> | InterfaceServiceStatus[];
  getPeers?: () => Promise<InterfacePeer[]> | InterfacePeer[];
  getRam?: () => { usedMb: number | null; totalMb: number | null };
  tailnetGuard?: boolean;
  now?: () => Date;
}

function hasSecretLikeValue(value: unknown, depth = 0): boolean {
  if (depth > 8) return true;
  if (typeof value === 'string') return SECRET_VALUE_PATTERN.test(value);
  if (Array.isArray(value)) return value.some((item) => hasSecretLikeValue(item, depth + 1));
  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_PATTERN.test(key)) return true;
      if (hasSecretLikeValue(nested, depth + 1)) return true;
    }
  }
  return false;
}

export function isLoopbackOrTailnetIp(raw: string | undefined): boolean {
  if (!raw) return true;
  const ip = raw.replace(/^::ffff:/, '').split('%')[0];
  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return true;
  const parts = ip.split('.').map((part) => Number(part));
  if (
    parts.length === 4 &&
    parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)
  ) {
    return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
  }
  return false;
}

function isLoopbackOrTailnet(req: Request): boolean {
  return isLoopbackOrTailnetIp(req.ip ?? req.socket.remoteAddress);
}

function classifyNodeRam(usedMb: number | null): InterfaceHealth {
  if (usedMb === null || !Number.isFinite(usedMb) || usedMb < 0) return 'UNKNOWN';
  if (usedMb > 4096) return 'DARK';
  if (usedMb > 3500) return 'DEGRADED';
  return 'LIVE';
}

function aggregateLocalHealth(
  services: InterfaceServiceStatus[],
  ramHealth: InterfaceHealth,
): InterfaceHealth {
  if (ramHealth === 'DARK') return 'DARK';
  const required = services.filter(
    (service) => service.name === 'bifrost_sidecar' || service.name === 'go_router',
  );
  const pool = required.length > 0 ? required : services;
  if (pool.length === 0) return 'UNKNOWN';
  const liveCount = pool.filter((service) => service.health === 'LIVE').length;
  if (liveCount === pool.length) {
    return ramHealth === 'DEGRADED' ? 'DEGRADED' : 'LIVE';
  }
  if (liveCount === 0) return 'DARK';
  return 'DEGRADED';
}

function probeTcp(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const finish = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

async function probeService(
  name: string,
  port: number,
  host = '127.0.0.1',
  timeoutMs = 400,
): Promise<InterfaceServiceStatus> {
  const ok = await probeTcp(host, port, timeoutMs);
  return {
    name,
    port,
    health: ok ? 'LIVE' : 'DARK',
    ...(ok ? {} : { reason: 'port closed or timed out' }),
  };
}

async function probePeerUrl(
  kind: InterfacePeer['kind'],
  label: string,
  rawUrl: string | undefined,
  timeoutMs = 2000,
): Promise<InterfacePeer> {
  if (!rawUrl) {
    return {
      kind,
      label,
      baseUrl: null,
      health: 'UNKNOWN',
      latencyMs: null,
      checkedAt: null,
      detail: 'not configured',
    };
  }
  let url: URL;
  try {
    url = new URL(rawUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('bad protocol');
  } catch {
    return {
      kind,
      label,
      baseUrl: null,
      health: 'UNKNOWN',
      latencyMs: null,
      checkedAt: null,
      detail: 'invalid URL',
    };
  }
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
  const started = Date.now();
  const ok = await probeTcp(url.hostname, port, timeoutMs);
  return {
    kind,
    label,
    baseUrl: url.origin,
    health: ok ? 'LIVE' : 'DARK',
    latencyMs: Date.now() - started,
    checkedAt: new Date().toISOString(),
    detail: ok ? 'tcp connect ok' : 'tcp connect failed',
  };
}

async function defaultServices(): Promise<InterfaceServiceStatus[]> {
  return Promise.all([
    probeService('bifrost_sidecar', 8011),
    probeService('go_router', 8077),
    probeService('cognitive_service', 8092),
    probeService('opencodex', 10100),
    probeService('omnivoice', 3002),
  ]);
}

async function defaultPeers(): Promise<InterfacePeer[]> {
  const [cybertronia, laptop, edge, vps] = await Promise.all([
    probePeerUrl('cybertronia', 'Cybertronia Local Gateway', 'http://127.0.0.1:3001', 500),
    probePeerUrl('laptop-server', 'Laptop Server', process.env.CAMELOT_LAPTOP_URL),
    probePeerUrl('edge-command-center', 'Edge Command Center', process.env.CAMELOT_EDGE_URL),
    probePeerUrl('vps-hub', 'VPS Hub', 'http://100.110.180.18:3001'),
  ]);
  return [cybertronia, laptop, edge, vps];
}

export function evaluateBifrostCommand(
  request: InterfaceCommandRequest,
): { ok: true } | { ok: false; status: 400 | 403 | 428; code: string; message: string } {
  return validateCommandShape(request);
}

function validateCommandShape(
  request: InterfaceCommandRequest,
): { ok: true } | { ok: false; status: 400 | 403 | 428; code: string; message: string } {
  if (!VALID_TARGETS.includes(request.target)) {
    return { ok: false, status: 403, code: 'DENIED_POLICY', message: 'Unknown command target.' };
  }
  if (
    typeof request.action !== 'string' ||
    request.action.length === 0 ||
    request.action.length > 64
  ) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_REQUEST',
      message: 'Valid action is required.',
    };
  }
  if (!VALID_RISK_CLASSES.includes(request.riskClass)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_REQUEST',
      message: 'Valid riskClass is required.',
    };
  }
  if (
    request.payload !== undefined &&
    (request.payload === null ||
      typeof request.payload !== 'object' ||
      Array.isArray(request.payload))
  ) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_REQUEST',
      message: 'payload must be an object.',
    };
  }
  if (request.payload !== undefined) {
    let bytes = 0;
    try {
      bytes = Buffer.byteLength(JSON.stringify(request.payload), 'utf8');
    } catch {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_REQUEST',
        message: 'payload is not serializable.',
      };
    }
    if (bytes > MAX_PAYLOAD_BYTES) {
      return {
        ok: false,
        status: 400,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'payload exceeds 16 KB.',
      };
    }
  }
  if (DENIED_ACTION_PATTERN.test(request.action)) {
    return {
      ok: false,
      status: 403,
      code: 'DENIED_POLICY',
      message: 'Action is forbidden by Anya L7 policy.',
    };
  }
  if (request.payload !== undefined && hasSecretLikeValue(request.payload)) {
    return {
      ok: false,
      status: 403,
      code: 'DENIED_SECRET',
      message: 'Payload contains secret-like keys or values.',
    };
  }
  if (!ALLOWLISTS[request.target][request.riskClass].includes(request.action)) {
    return {
      ok: false,
      status: 403,
      code: 'DENIED_UNKNOWN_ACTION',
      message: 'Action is not in the target allowlist for this risk class.',
    };
  }
  if (request.riskClass === 'high' || request.riskClass === 'destructive') {
    const token = typeof request.approvalToken === 'string' ? request.approvalToken.trim() : '';
    if (!token) {
      return {
        ok: false,
        status: 428,
        code: 'HITL_REQUIRED',
        message: 'Human approval is required for this risk class.',
      };
    }
  }
  return { ok: true };
}

function enqueueFailureStatus(code: string | undefined): 400 | 403 {
  return code === 'DENIED_SECRET' || code === 'DENIED_POLICY' ? 403 : 400;
}

export async function buildInterfaceNodeStatus(
  options: Pick<InterfaceRouterOptions, 'cloudbrain' | 'getServices' | 'getRam' | 'now'>,
): Promise<InterfaceNodeStatus> {
  const now = options.now ?? (() => new Date());
  const [services, cloudbrain, ram] = await Promise.all([
    options.getServices ? options.getServices() : defaultServices(),
    options.cloudbrain.getStatus(),
    Promise.resolve(
      options.getRam
        ? options.getRam()
        : {
            usedMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
            totalMb: Math.round(os.totalmem() / (1024 * 1024)),
          },
    ),
  ]);
  const ramHealth = classifyNodeRam(ram.usedMb);
  const health = aggregateLocalHealth(services, ramHealth);
  return {
    schemaVersion: INTERFACE_SCHEMA_VERSION,
    nodeId: 'cybertronia',
    generatedAt: now().toISOString(),
    health,
    services,
    ram: {
      usedMb: ram.usedMb,
      totalMb: ram.totalMb,
      ceilingMb: 4096,
      health: ramHealth,
    },
    cloudbrain,
    secretsSerialized: false,
  };
}

export async function buildInterfacePeers(
  options: Pick<InterfaceRouterOptions, 'getPeers'> = {},
): Promise<InterfacePeer[]> {
  return options.getPeers ? options.getPeers() : defaultPeers();
}

export function createInterfaceRouter(options: InterfaceRouterOptions): Router {
  const router = Router();
  const now = options.now ?? (() => new Date());
  const tailnetGuard = options.tailnetGuard ?? true;

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (tailnetGuard && !isLoopbackOrTailnet(req)) {
      res.status(403).json({
        error: 'TAILNET_ONLY',
        code: 'DENIED_POLICY',
        message: 'Interface routes are limited to loopback and Tailscale clients.',
      });
      return;
    }
    next();
  });

  router.get('/status', async (_req, res) => {
    try {
      res.status(200).json(await buildInterfaceNodeStatus(options));
    } catch {
      res.status(503).json({
        error: 'STATUS_UNAVAILABLE',
        code: 'STATUS_UNAVAILABLE',
        message: 'Interface status could not be assembled.',
      });
    }
  });

  router.get('/peers', async (_req, res) => {
    try {
      res.status(200).json({
        generatedAt: now().toISOString(),
        peers: await buildInterfacePeers(options),
        secretsSerialized: false,
      });
    } catch {
      res.status(503).json({
        error: 'PEERS_UNAVAILABLE',
        code: 'PEERS_UNAVAILABLE',
        message: 'Peer probe failed.',
      });
    }
  });

  router.get('/cloudbrain/status', async (_req, res) => {
    try {
      const cloudbrain = await options.cloudbrain.getStatus();
      res.status(200).json({
        schemaVersion: INTERFACE_SCHEMA_VERSION,
        nodeId: 'cybertronia',
        generatedAt: cloudbrain.generatedAt ?? now().toISOString(),
        tiers: {
          l1: cloudbrain.l1,
          l2: cloudbrain.l2,
          l3: cloudbrain.l3,
          l4: cloudbrain.l4,
        },
        authorityEpoch: cloudbrain.authorityEpoch,
        syncSequence: cloudbrain.syncSequence,
        cloudbrain,
        secretsSerialized: false,
      });
    } catch {
      res.status(503).json({
        error: 'CLOUDBRAIN_STATUS_UNAVAILABLE',
        code: 'CLOUDBRAIN_STATUS_UNAVAILABLE',
        message: 'CloudBrain status could not be assembled.',
      });
    }
  });

  const operatorGuards: RequestHandler[] = [];
  if (options.requireOperator) operatorGuards.push(options.requireOperator);

  router.post('/commands', ...operatorGuards, (req, res) => {
    const body = (req.body ?? {}) as Partial<InterfaceCommandRequest> & Record<string, unknown>;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ error: 'INVALID_REQUEST', message: 'JSON object body required.' });
      return;
    }
    const request: InterfaceCommandRequest = {
      target: body.target as InterfaceCommandTarget,
      action: body.action as string,
      riskClass: body.riskClass as InterfaceRiskClass,
      ...(typeof body.approvalToken === 'string' ? { approvalToken: body.approvalToken } : {}),
      ...(body.payload !== undefined ? { payload: body.payload as Record<string, unknown> } : {}),
    };
    const decision = validateCommandShape(request);
    if (!decision.ok) {
      res.status(decision.status).json({
        error: decision.code,
        code: decision.code,
        message: decision.message,
      });
      return;
    }

    const enqueued = options.enqueue?.({
      target: request.target,
      action: request.action,
      riskClass: request.riskClass,
      ...(request.payload !== undefined ? { payload: request.payload } : {}),
    });
    if (enqueued && !enqueued.accepted) {
      res.status(enqueueFailureStatus(enqueued.code)).json({
        error: enqueued.code ?? 'ENQUEUE_FAILED',
        code: enqueued.code ?? 'ENQUEUE_FAILED',
        message: enqueued.message ?? 'Command could not be queued.',
      });
      return;
    }
    const acceptedAt = now().toISOString();
    res.status(202).json({
      accepted: true,
      target: request.target,
      action: request.action,
      messageId: enqueued?.event?.id ?? randomUUID(),
      queuedAt: enqueued?.event?.createdAt ?? acceptedAt,
      secretsSerialized: false,
    });
  });

  router.post('/cloudbrain/sync', ...operatorGuards, async (req, res) => {
    const body = (req.body ?? {}) as { reason?: unknown; payload?: unknown };
    if (body && typeof body === 'object' && hasSecretLikeValue(body)) {
      res.status(403).json({
        error: 'DENIED_SECRET',
        code: 'DENIED_SECRET',
        message: 'Sync request contains secret-like keys or values.',
      });
      return;
    }
    const reason =
      typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 200)
        : 'operator-request';
    const sync = await options.cloudbrain.requestSync(reason);
    let enqueued: EnqueueResult | undefined;
    if (options.enqueueSync) {
      enqueued = options.enqueueSync(reason);
    } else if (options.enqueue) {
      enqueued = options.enqueue({
        target: 'cybertronia',
        action: 'cloudbrain.sync',
        riskClass: 'low',
        payload: { reason },
      });
    }
    if (enqueued && !enqueued.accepted) {
      res.status(enqueueFailureStatus(enqueued.code)).json({
        error: enqueued.code ?? 'ENQUEUE_FAILED',
        code: enqueued.code ?? 'ENQUEUE_FAILED',
        message: enqueued.message ?? 'Sync request could not be queued.',
      });
      return;
    }
    res.status(202).json({
      queued: Boolean(enqueued?.accepted),
      requested: sync.requested,
      requestedAt: sync.requestedAt,
      reason: sync.reason,
      messageId: enqueued?.event?.id,
      secretsSerialized: false,
    });
  });

  return router;
}
