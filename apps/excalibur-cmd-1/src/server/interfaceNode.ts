// SPDX-License-Identifier: MIT
// Edge command center interface-node adapter (T30 status, T32 gated commands).
// Server-side Anya L7 policy revalidation: no secret-like payloads, no
// non-allowlisted actions, HITL required for high/destructive risk.

import { randomUUID } from 'node:crypto';
import { type Request, type Response, Router } from 'express';

const SECRET_KEY_PATTERN = /(secret|token|key|password)/i;
const SECRET_VALUE_PATTERN =
  /(-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{8,}|\bghp_[A-Za-z0-9]{12,}|\bAKIA[0-9A-Z]{16}\b)/;
const DENIED_ACTION_PATTERN =
  /(paid.?cloud|auto[_\-]?deploy|auto[_\-]?merge|force[_\-]?push|main[_\-]?write|direct[_\-]?main|secret[_\-]?export|policy[_\-]?admin|lease[_\-]?issue)/i;
const MAX_PAYLOAD_BYTES = 16 * 1024;

type InterfaceRiskClass = 'read_only' | 'low' | 'high' | 'destructive';

const ALLOWLISTS: Record<InterfaceRiskClass, readonly string[]> = {
  read_only: ['health.check', 'status.read'],
  low: ['notify.send', 'voice.speak', 'command.queue'],
  high: ['device.reboot', 'uplink.restart'],
  destructive: [],
};

const VALID_RISK_CLASSES: readonly InterfaceRiskClass[] = [
  'read_only',
  'low',
  'high',
  'destructive',
];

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

function classifyRam(usedMb: number): 'LIVE' | 'DEGRADED' | 'DARK' {
  if (usedMb > 4096) return 'DARK';
  if (usedMb > 3500) return 'DEGRADED';
  return 'LIVE';
}

function buildStatus() {
  const usedMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
  const ramHealth = classifyRam(usedMb);
  return {
    schemaVersion: 'interface-node/1',
    nodeId: 'edge-command-center',
    generatedAt: new Date().toISOString(),
    uptimeSec: Math.floor(process.uptime()),
    health: ramHealth === 'DARK' ? 'DARK' : ramHealth,
    services: [
      {
        name: 'edge-command-api',
        health: 'LIVE',
        port: Number(process.env.EXCALIBUR_CMD_PORT || process.env.PORT || 3000),
      },
      {
        name: 'voice-orb',
        health: process.env.CAMELOT_VOICE_ORB_ADDR ? 'UNKNOWN' : 'UNKNOWN',
        reason: process.env.CAMELOT_VOICE_ORB_ADDR
          ? 'configured; UDP health not probed here'
          : 'not configured',
      },
      {
        name: 's26-uplink',
        health: process.env.CAMELOT_HUB_URL ? 'UNKNOWN' : 'UNKNOWN',
        reason: process.env.CAMELOT_HUB_URL
          ? 'configured; spool health not probed here'
          : 'not configured',
      },
    ],
    ram: { usedMb, totalMb: null, ceilingMb: 4096, health: ramHealth },
    cloudbrain: { l1: 'UNKNOWN', l2: 'UNKNOWN', l3: 'UNKNOWN', l4: 'UNKNOWN' },
    voice: {
      orbConfigured: Boolean(process.env.CAMELOT_VOICE_ORB_ADDR),
      uplinkConfigured: Boolean(process.env.CAMELOT_HUB_URL),
    },
    secretsSerialized: false as const,
  };
}

function rejectCommand(req: Request, res: Response) {
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    res.status(400).json({ error: 'INVALID_REQUEST', message: 'JSON object body required.' });
    return;
  }
  const target = body.target;
  const action = body.action;
  const riskClass = body.riskClass;
  const payload = body.payload;
  const approvalToken = body.approvalToken;

  if (target !== 'edge-command-center') {
    res.status(403).json({
      error: 'DENIED_POLICY',
      code: 'DENIED_POLICY',
      message: 'This gateway handles edge-command-center commands only.',
    });
    return;
  }
  if (typeof action !== 'string' || action.length === 0 || action.length > 64) {
    res.status(400).json({ error: 'INVALID_REQUEST', message: 'Valid action is required.' });
    return;
  }
  if (
    typeof riskClass !== 'string' ||
    !VALID_RISK_CLASSES.includes(riskClass as InterfaceRiskClass)
  ) {
    res.status(400).json({ error: 'INVALID_REQUEST', message: 'Valid riskClass is required.' });
    return;
  }
  if (
    payload !== undefined &&
    (typeof payload !== 'object' || payload === null || Array.isArray(payload))
  ) {
    res.status(400).json({ error: 'INVALID_REQUEST', message: 'payload must be an object.' });
    return;
  }
  if (payload !== undefined) {
    let bytes = 0;
    try {
      bytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
    } catch {
      res.status(400).json({ error: 'INVALID_REQUEST', message: 'payload is not serializable.' });
      return;
    }
    if (bytes > MAX_PAYLOAD_BYTES) {
      res.status(400).json({ error: 'PAYLOAD_TOO_LARGE', message: 'payload exceeds 16 KB.' });
      return;
    }
  }
  if (DENIED_ACTION_PATTERN.test(action)) {
    res.status(403).json({
      error: 'DENIED_POLICY',
      code: 'DENIED_POLICY',
      message: 'Action is forbidden by Anya L7 policy.',
    });
    return;
  }
  if (payload !== undefined && hasSecretLikeValue(payload)) {
    res.status(403).json({
      error: 'DENIED_SECRET',
      code: 'DENIED_SECRET',
      message: 'Payload contains secret-like keys or values.',
    });
    return;
  }
  const risk = riskClass as InterfaceRiskClass;
  if (!ALLOWLISTS[risk].includes(action)) {
    res.status(403).json({
      error: 'DENIED_UNKNOWN_ACTION',
      code: 'DENIED_UNKNOWN_ACTION',
      message: 'Action is not in the edge allowlist for this risk class.',
    });
    return;
  }
  if (risk === 'high' || risk === 'destructive') {
    const token = typeof approvalToken === 'string' ? approvalToken.trim() : '';
    if (!token) {
      res.status(428).json({
        error: 'HITL_REQUIRED',
        code: 'HITL_REQUIRED',
        message: 'Human approval is required for this risk class.',
      });
      return;
    }
  }
  res.status(202).json({
    accepted: true,
    target,
    action,
    riskClass: risk,
    messageId: randomUUID(),
    queuedAt: new Date().toISOString(),
    secretsSerialized: false,
  });
}

export const interfaceNodeRouter = Router();

interfaceNodeRouter.get('/status', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json(buildStatus());
});

interfaceNodeRouter.post('/commands', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  rejectCommand(req, res);
});
