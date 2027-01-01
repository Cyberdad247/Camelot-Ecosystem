// SPDX-License-Identifier: MIT

import { describe, expect, it } from 'vitest';
import {
  probeFederatedPeers,
  probeHybridEndpoints,
  resolveFederatedPeerEndpoints,
} from './hybridSync';

describe('VMAX Hybrid Node Failover', () => {
  it('selects PRIMARY_CYBERTRONIA when local Bifrost responds healthy', async () => {
    const mockFetch = (async () => ({ ok: true })) as unknown as typeof fetch;
    const res = await probeHybridEndpoints(
      [
        { tier: 'PRIMARY_CYBERTRONIA', label: 'Cybertronia', baseUrl: 'http://127.0.0.1:3001' },
        { tier: 'FAILOVER_VPS_HUB', label: 'VPS Hub', baseUrl: 'http://100.110.180.18:3001' },
      ],
      mockFetch,
    );
    expect(res.tier).toBe('PRIMARY_CYBERTRONIA');
    expect(res.activeBaseUrl).toBe('http://127.0.0.1:3001');
  });

  it('fails over to FAILOVER_VPS_HUB when Cybertronia is offline', async () => {
    const mockFetch = (async (url: string) => {
      if (url.includes('127.0.0.1')) throw new Error('ECONNREFUSED');
      return { ok: true };
    }) as unknown as typeof fetch;
    const res = await probeHybridEndpoints(
      [
        { tier: 'PRIMARY_CYBERTRONIA', label: 'Cybertronia', baseUrl: 'http://127.0.0.1:3001' },
        { tier: 'FAILOVER_VPS_HUB', label: 'VPS Hub', baseUrl: 'http://100.110.180.18:3001' },
      ],
      mockFetch,
    );
    expect(res.tier).toBe('FAILOVER_VPS_HUB');
    expect(res.activeBaseUrl).toBe('http://100.110.180.18:3001');
  });

  it('resolves federated peers without changing authority endpoints', () => {
    expect(
      resolveFederatedPeerEndpoints({
        CAMELOT_LAPTOP_URL: 'http://100.118.224.52:3001/',
        CAMELOT_EDGE_URL: 'http://100.106.246.126:3010',
      }),
    ).toEqual({
      laptopServer: 'http://100.118.224.52:3001',
      edgeCommandCenter: 'http://100.106.246.126:3010',
    });
    expect(resolveFederatedPeerEndpoints({})).toEqual({
      laptopServer: null,
      edgeCommandCenter: null,
    });
  });

  it('marks missing laptop and edge peers as UNKNOWN and live peers as LIVE', async () => {
    const missing = await probeFederatedPeers({}, (async () => {
      throw new Error('should not fetch');
    }) as unknown as typeof fetch);
    expect(missing.every((peer) => peer.health === 'UNKNOWN')).toBe(true);

    const live = await probeFederatedPeers(
      {
        CAMELOT_LAPTOP_URL: 'http://100.118.224.52:3001',
        CAMELOT_EDGE_URL: 'http://100.106.246.126:3010',
      },
      (async () => ({ ok: true, status: 200 })) as unknown as typeof fetch,
    );
    expect(live.map((peer) => peer.health)).toEqual(['LIVE', 'LIVE']);
  });

  it('falls back to OFFLINE_EDGE when both Cybertronia and VPS Hub are unreachable', async () => {
    const mockFetch = (async () => {
      throw new Error('OFFLINE');
    }) as unknown as typeof fetch;
    const res = await probeHybridEndpoints(
      [
        { tier: 'PRIMARY_CYBERTRONIA', label: 'Cybertronia', baseUrl: 'http://127.0.0.1:3001' },
        { tier: 'FAILOVER_VPS_HUB', label: 'VPS Hub', baseUrl: 'http://100.110.180.18:3001' },
      ],
      mockFetch,
    );
    expect(res.tier).toBe('OFFLINE_EDGE');
    expect(res.activeBaseUrl).toBeNull();
  });
});
