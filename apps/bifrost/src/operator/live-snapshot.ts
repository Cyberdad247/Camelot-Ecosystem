// SPDX-License-Identifier: MIT

import type { ActorRole, OperatorTaskSnapshot, ReceiptSummary } from './contracts';
import { GIDEON_UNAVAILABLE } from './gideon';
import type { ManifestRegistry, RegisteredManifest } from './manifests';
import type { EventStore, StoredEvent } from './receipts';

export interface SnapshotSources {
  manifests: ManifestRegistry;
  store: EventStore;
  gideonConnected: boolean;
  now: Date;
}

function approvalState(entry: RegisteredManifest, now: Date): string {
  if (entry.decision) return entry.decision;
  return Date.parse(entry.manifest.expiresAt) <= now.getTime() ? 'EXPIRED' : 'APPROVAL_REQUIRED';
}

function approvalFor(taskId: string, sources: SnapshotSources): Record<string, unknown> {
  const entry = sources.manifests.latestFor(taskId);
  if (!entry) {
    return sources.gideonConnected ? { state: 'NO_PENDING_CHANGE' } : { ...GIDEON_UNAVAILABLE };
  }
  const { manifest } = entry;
  const state = approvalState(entry, sources.now);
  if (state === 'APPROVAL_REQUIRED' && !sources.gideonConnected) {
    return { ...GIDEON_UNAVAILABLE, manifest };
  }
  return { state, manifest };
}

function summary(event: StoredEvent): ReceiptSummary {
  const { eventId, taskId, correlationId, kind, timestamp, payloadHash, parentHash } = event;
  const actor = { id: event.actorId, role: event.actorRole as ActorRole };
  const { integrity } = event;
  return {
    receiptId: eventId,
    eventId,
    taskId,
    correlationId,
    kind,
    timestamp,
    actor,
    payloadHash,
    parentHash,
    integrity,
  };
}

/** What Bifrost actually knows about a task. Panels it has no source for stay
 * empty: an operator must never approve next to invented results. */
export async function liveSnapshot(
  taskId: string,
  sources: SnapshotSources,
): Promise<OperatorTaskSnapshot> {
  const events = await sources.store.listByTask(taskId);
  const chain = await sources.store.verifyChain(taskId);
  const allVerified = events.length > 0 && events.every((e) => e.integrity === 'verified');
  return {
    schemaVersion: 'operator-task-snapshot/1',
    taskId,
    correlationId: sources.manifests.latestFor(taskId)?.manifest.correlationId ?? `cor_${taskId}`,
    generatedAt: sources.now.toISOString(),
    integrity: !chain.valid ? 'integrity_failed' : allVerified ? 'verified' : 'pending_anchor',
    intent: {},
    approval: approvalFor(taskId, sources),
    taskGraph: [],
    diffs: [],
    tests: [],
    receipts: events.map(summary),
  };
}
