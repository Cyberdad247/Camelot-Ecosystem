// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import {
  OMARCHY_AGENT_MATRIX,
  buildBaselineOmarchySnapshot,
  defaultOmarchySlices,
  fetchOmarchySnapshot,
  validateLaw03SliceBudget,
} from './omarchy';

describe('omarchy telemetry and Law 03 governance', () => {
  it('keeps canonical node and hub slice budgets within Global Law 03 ceilings', () => {
    expect(validateLaw03SliceBudget(defaultOmarchySlices(false), false)).toBe(true);
    expect(validateLaw03SliceBudget(defaultOmarchySlices(true), true)).toBe(true);
  });

  it('enforces vMAX 3.1 non-escalation across the Omarchy agent matrix', () => {
    expect(OMARCHY_AGENT_MATRIX.length).toBeGreaterThanOrEqual(7);
    for (const route of OMARCHY_AGENT_MATRIX) {
      expect(route.canSelfAuthorize).toBe(false);
    }
  });

  it('falls back cleanly to offline baseline when endpoint is absent or unreachable', async () => {
    const noUrl = await fetchOmarchySnapshot(null, false);
    expect(noUrl.source).toBe('offline_baseline');
    expect(noUrl.excaliburMobile.arch).toBe('aarch64');

    const failedFetch: typeof fetch = async () => {
      throw new Error('offline');
    };
    const unreachable = await fetchOmarchySnapshot('http://127.0.0.1:3001', false, failedFetch);
    expect(unreachable.source).toBe('offline_baseline');
  });

  it('normalizes live /api/omarchy/status metrics and flags Law 03 pressure/breach', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify([
          { name: 'camelot-critical.slice', memory_use: '200 MB', tasks: '12', status: 'ACTIVE' },
          { name: 'camelot-control.slice', memory_use: '700 MB', tasks: '22', status: 'ACTIVE' },
          { name: 'camelot-workers.slice', memory_use: '1800 MB', tasks: '44', status: 'ACTIVE' },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );

    const snap = await fetchOmarchySnapshot('http://127.0.0.1:3001', false, mockFetch);
    expect(snap.source).toBe('live');

    const critical = snap.slices.find((s) => s.name === 'camelot-critical.slice');
    const control = snap.slices.find((s) => s.name === 'camelot-control.slice');
    const workers = snap.slices.find((s) => s.name === 'camelot-workers.slice');

    expect(critical?.status).toBe('HEALTHY');
    expect(critical?.memoryCurrentMb).toBe(200);
    expect(control?.status).toBe('PRESSURE');
    expect(workers?.status).toBe('BREACH');
  });

  it('builds baseline snapshot with S26 Ultra mobile ceiling', () => {
    const snap = buildBaselineOmarchySnapshot(true);
    expect(snap.hostRole).toBe('HUB_8GB');
    expect(snap.ramCeilingMb).toBe(8192);
    expect(snap.excaliburMobile.ramCeilingMb).toBe(3584);
  });
});
