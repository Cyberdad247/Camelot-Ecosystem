// SPDX-License-Identifier: MIT

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createInterfaceCloudBrain } from './interfaceCloudbrain';
import type { WorldTreeCascadeStatus } from './worldtree/contracts';

function fakeCascade(
  overrides?: Partial<Record<'l1' | 'l2' | 'l3' | 'l4', string>>,
): WorldTreeCascadeStatus {
  return {
    worldTreeRootUuid: 'a0a4bfb9-e847-4c38-be39-7aee398f0795',
    tiers: {
      tier1_flash: { status: overrides?.l1 ?? 'online', l1Entries: 0 },
      tier2_vector: { status: overrides?.l2 ?? 'degraded' },
      tier3_vfs: { status: overrides?.l3 ?? 'online', openNotebookDir: 'x', manifestLoaded: true },
      tier4_cloudbrain: {
        status: overrides?.l4 ?? 'unconfigured',
        mode: 'UNCONFIGURED',
        relayConfigured: false,
      },
    },
    manifest: {
      loaded: true,
      version: '2.0.0',
      totalNotebooks: 352,
      activeSovereignKnights: 0,
      worldTreeRootUuid: 'a0a4bfb9-e847-4c38-be39-7aee398f0795',
      categories: [],
      manifestPath: 'x',
    },
    metrics: {
      totalQueries: 0,
      hitsByTier: { tier1_flash: 0, tier2_vector: 0, tier3_vfs: 0, tier4_cloudbrain: 0, miss: 0 },
      tokenReductionPct: 0,
      l1CacheEntries: 0,
      l1MaxEntries: 256,
      airGappedBlocks: 0,
    },
  } as unknown as WorldTreeCascadeStatus;
}

describe('Interface CloudBrain bridge', () => {
  it('maps cascade tiers without inventing state', async () => {
    const bridge = createInterfaceCloudBrain({
      getCascadeStatus: () => fakeCascade(),
      getHubMeta: () => ({ authorityEpoch: 7, syncSequence: 11 }),
      now: () => '2026-12-31T00:00:00.000Z',
    });
    const status = await bridge.getStatus();
    expect(status).toMatchObject({
      l1: 'LIVE',
      l2: 'DEGRADED',
      l3: 'LIVE',
      l4: 'UNKNOWN',
      authorityEpoch: 7,
      syncSequence: 11,
      generatedAt: '2026-12-31T00:00:00.000Z',
      secretsSerialized: false,
    });
  });

  it('falls back to L3 directory presence when no cascade is injected', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'interface-cloudbrain-'));
    const bridge = createInterfaceCloudBrain({ openNotebookDir: tmp });
    const status = await bridge.getStatus();
    expect(status.l3).toBe('LIVE');
    expect(status.l1).toBe('UNKNOWN');
    expect(status.l2).toBe('UNKNOWN');
    expect(status.l4).toBe('UNKNOWN');

    const missing = createInterfaceCloudBrain({ openNotebookDir: path.join(tmp, 'missing') });
    expect((await missing.getStatus()).l3).toBe('DARK');
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('handles a throwing cascade as UNKNOWN/DARK and builds sync requests', async () => {
    const bridge = createInterfaceCloudBrain({
      getCascadeStatus: () => {
        throw new Error('cascade down');
      },
      now: () => '2026-12-31T00:00:00.000Z',
    });
    const status = await bridge.getStatus();
    expect(status).toMatchObject({ l1: 'UNKNOWN', l3: 'DARK', l4: 'UNKNOWN' });
    await expect(bridge.requestSync('  operator  ')).resolves.toEqual({
      requested: true,
      requestedAt: '2026-12-31T00:00:00.000Z',
      reason: 'operator',
    });
  });
});
