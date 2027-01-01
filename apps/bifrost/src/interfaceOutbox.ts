// SPDX-License-Identifier: MIT
// Bounded offline outbox + CloudBrain sync queue using L3 local tissue (T61).

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  InterfaceCommandTarget,
  InterfaceOutboxEvent,
  InterfaceRiskClass,
} from './interface_types';

const SECRET_KEY_PATTERN = /(secret|token|key|password)/i;
const SECRET_VALUE_PATTERN =
  /(-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{8,}|\bghp_[A-Za-z0-9]{12,}|\bAKIA[0-9A-Z]{16}\b)/;
const DEFAULT_MAX_EVENT_BYTES = 256 * 1024;

export interface InterfaceOutboxOptions {
  filePath?: string;
  repoRoot?: string;
  now?: () => string;
  maxEventBytes?: number;
}

export interface InterfaceOutboxEventRecord extends InterfaceOutboxEvent {
  payload?: Record<string, unknown>;
  authorityEpoch?: number;
  syncSequence?: number;
}

export interface OutboxEnqueueInput {
  target: InterfaceCommandTarget;
  action: string;
  riskClass: InterfaceRiskClass;
  payload?: Record<string, unknown>;
}

export type OutboxEnqueueResult =
  | { accepted: true; event: InterfaceOutboxEventRecord }
  | {
      accepted: false;
      code: 'PAYLOAD_TOO_LARGE' | 'DENIED_SECRET' | 'INVALID_REQUEST' | 'WRITE_FAILED';
      message: string;
    };

export interface OutboxDrainResult {
  drained: number;
  failed: number;
  remaining: number;
}

export interface InterfaceOutbox {
  readonly filePath: string;
  enqueue(input: OutboxEnqueueInput): OutboxEnqueueResult;
  enqueueSyncRequest(reason: string): OutboxEnqueueResult;
  listPending(): InterfaceOutboxEventRecord[];
  drain(
    send: (event: InterfaceOutboxEventRecord) => Promise<{
      authorityEpoch: number;
      syncSequence: number;
    }>,
  ): Promise<OutboxDrainResult>;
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

export function resolveOutboxFilePath(repoRoot?: string): string {
  if (process.env.CAMELOT_INTERFACE_OUTBOX_PATH) return process.env.CAMELOT_INTERFACE_OUTBOX_PATH;
  const root = repoRoot ?? process.env.CAMELOT_REPO_ROOT ?? path.resolve(__dirname, '../../..');
  return path.join(root, '03_VAULT', 'runtime_state', 'open_notebook', 'interface_outbox.ndjson');
}

export function createInterfaceOutbox(options: InterfaceOutboxOptions = {}): InterfaceOutbox {
  const filePath = options.filePath ?? resolveOutboxFilePath(options.repoRoot);
  const now = options.now ?? (() => new Date().toISOString());
  const maxEventBytes = options.maxEventBytes ?? DEFAULT_MAX_EVENT_BYTES;

  const appendRecord = (record: InterfaceOutboxEventRecord): boolean => {
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.appendFileSync(filePath, `${JSON.stringify(record)}\n`, 'utf8');
      return true;
    } catch {
      return false;
    }
  };

  const readRecords = (): InterfaceOutboxEventRecord[] => {
    let raw = '';
    try {
      raw = fs.readFileSync(filePath, 'utf8');
    } catch {
      return [];
    }
    const records: InterfaceOutboxEventRecord[] = [];
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as InterfaceOutboxEventRecord;
        if (parsed && typeof parsed.id === 'string' && typeof parsed.state === 'string') {
          records.push(parsed);
        }
      } catch {
        // Ignore a corrupted line; queue must stay usable.
      }
    }
    return records;
  };

  const latestById = (): Map<string, InterfaceOutboxEventRecord> => {
    const latest = new Map<string, InterfaceOutboxEventRecord>();
    for (const record of readRecords()) {
      latest.set(record.id, record);
    }
    return latest;
  };

  const enqueue = (input: OutboxEnqueueInput): OutboxEnqueueResult => {
    if (
      !VALID_TARGETS.includes(input.target) ||
      !VALID_RISK_CLASSES.includes(input.riskClass) ||
      typeof input.action !== 'string' ||
      input.action.length === 0 ||
      input.action.length > 64
    ) {
      return { accepted: false, code: 'INVALID_REQUEST', message: 'Invalid outbox event.' };
    }
    if (input.payload !== undefined && hasSecretLikeValue(input.payload)) {
      return {
        accepted: false,
        code: 'DENIED_SECRET',
        message: 'Payload contains secret-like keys or values.',
      };
    }
    let serialized = '';
    try {
      serialized = JSON.stringify({
        target: input.target,
        action: input.action,
        riskClass: input.riskClass,
        payload: input.payload,
      });
    } catch {
      return { accepted: false, code: 'INVALID_REQUEST', message: 'Payload is not serializable.' };
    }
    if (Buffer.byteLength(serialized, 'utf8') > maxEventBytes) {
      return {
        accepted: false,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Event exceeds the outbox byte cap.',
      };
    }
    const event: InterfaceOutboxEventRecord = {
      id: randomUUID(),
      createdAt: now(),
      target: input.target,
      action: input.action,
      riskClass: input.riskClass,
      attempts: 0,
      state: 'queued',
      ...(input.payload !== undefined ? { payload: input.payload } : {}),
    };
    if (!appendRecord(event)) {
      return { accepted: false, code: 'WRITE_FAILED', message: 'Outbox file is not writable.' };
    }
    return { accepted: true, event };
  };

  const enqueueSyncRequest = (reason: string): OutboxEnqueueResult => {
    const cleanReason = reason.trim().slice(0, 200) || 'operator-request';
    if (hasSecretLikeValue({ reason: cleanReason })) {
      return {
        accepted: false,
        code: 'DENIED_SECRET',
        message: 'Sync reason contains secret-like content.',
      };
    }
    return enqueue({
      target: 'cybertronia',
      action: 'cloudbrain.sync',
      riskClass: 'low',
      payload: { reason: cleanReason },
    });
  };

  const listPending = (): InterfaceOutboxEventRecord[] =>
    [...latestById().values()].filter((record) => record.state === 'queued');

  const drain = async (
    send: (event: InterfaceOutboxEventRecord) => Promise<{
      authorityEpoch: number;
      syncSequence: number;
    }>,
  ): Promise<OutboxDrainResult> => {
    let drained = 0;
    let failed = 0;
    for (const record of listPending()) {
      try {
        const meta = await send(record);
        if (
          !meta ||
          typeof meta.authorityEpoch !== 'number' ||
          typeof meta.syncSequence !== 'number'
        ) {
          throw new Error('hub metadata missing');
        }
        const ok = appendRecord({
          ...record,
          state: 'drained',
          authorityEpoch: meta.authorityEpoch,
          syncSequence: meta.syncSequence,
        });
        if (!ok) throw new Error('outbox write failed');
        drained += 1;
      } catch (err) {
        failed += 1;
        appendRecord({
          ...record,
          state: 'queued',
          attempts: record.attempts + 1,
          lastError: (err instanceof Error ? err.message : 'send failed').slice(0, 160),
        });
        break;
      }
    }
    return { drained, failed, remaining: listPending().length };
  };

  return {
    filePath,
    enqueue,
    enqueueSyncRequest,
    listPending,
    drain,
  };
}
