// SPDX-License-Identifier: MIT
// Hybrid Node Discovery & Auto-Failover Client for Camelot-OS VMAX PWA Shell.
// Primary: Cybertronia (same-origin Bifrost :3001)
// Failover: vps-camelot-hub (100.110.180.18:3001)
// Offline: OFFLINE_EDGE (Service Worker + WebGPU/WebLLM JEV_OMEGA)

import type { InterfaceHealth, InterfacePeer } from './interfaceContract';

export type ActiveNodeTier = 'PRIMARY_CYBERTRONIA' | 'FAILOVER_VPS_HUB' | 'OFFLINE_EDGE';

export interface NodeEndpoint {
  tier: Exclude<ActiveNodeTier, 'OFFLINE_EDGE'>;
  label: string;
  baseUrl: string;
}

export interface HybridSyncResolution {
  tier: ActiveNodeTier;
  activeBaseUrl: string | null;
  label: string;
  latencyMs: number | null;
  checkedAt: string;
}

export interface VpsMaxStateSummary {
  hubId: string;
  startupKnight: string;
  middleware: string;
  authorityEpoch: number;
  syncSequence: number;
  reconcileState: string;
  ramGovernance: {
    hostUsedMb: number;
    hostTotalMb: number;
    nodeCeilingMb: number;
    serverCeilingMb: number;
  };
  nodes: Array<{
    id: string;
    name: string;
    ip: string;
    role: string;
    status: string;
    governingKnight?: string;
  }>;
  upstreamRemotes: Array<{
    id: string;
    name: string;
    url: string;
    role: string;
  }>;
}

export interface MultiVoicePersonaSummary {
  knightId: string;
  displayName: string;
  role: string;
  voice: {
    voiceId: string;
    preferredLocalEngine: string;
    billSafe: boolean;
  };
}

export interface MultiVoiceRouteResponse {
  knightId: string;
  displayName: string;
  middleware: string;
  routingSource: string;
  voice: {
    voiceId: string;
    preferredLocalEngine: string;
    billSafe: boolean;
  };
}

export interface FederatedPeerEnv {
  CAMELOT_LAPTOP_URL?: string;
  CAMELOT_EDGE_URL?: string;
}

export interface FederatedPeerEndpoints {
  laptopServer: string | null;
  edgeCommandCenter: string | null;
}

function readFederatedPeerEnv(): FederatedPeerEnv {
  const meta = import.meta as unknown as { env?: Record<string, string | undefined> };
  const env = meta.env ?? {};
  return {
    CAMELOT_LAPTOP_URL: env.CAMELOT_LAPTOP_URL ?? env.VITE_LAPTOP_SERVER_URL,
    CAMELOT_EDGE_URL: env.CAMELOT_EDGE_URL ?? env.VITE_EDGE_COMMAND_URL,
  };
}

function normalizePeerUrl(raw: string | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Resolve federated peer endpoints. These peers never change the authority failover order. */
export function resolveFederatedPeerEndpoints(
  env: FederatedPeerEnv = readFederatedPeerEnv(),
): FederatedPeerEndpoints {
  return {
    laptopServer: normalizePeerUrl(env.CAMELOT_LAPTOP_URL),
    edgeCommandCenter: normalizePeerUrl(env.CAMELOT_EDGE_URL),
  };
}

export async function probeFederatedPeers(
  env: FederatedPeerEnv = readFederatedPeerEnv(),
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 2000,
): Promise<InterfacePeer[]> {
  const endpoints = resolveFederatedPeerEndpoints(env);
  const descriptors: Array<{ kind: InterfacePeer['kind']; label: string; baseUrl: string | null }> =
    [
      { kind: 'laptop-server', label: 'Laptop Server', baseUrl: endpoints.laptopServer },
      {
        kind: 'edge-command-center',
        label: 'Edge Command Center',
        baseUrl: endpoints.edgeCommandCenter,
      },
    ];
  return Promise.all(
    descriptors.map(async (peer): Promise<InterfacePeer> => {
      if (!peer.baseUrl) {
        return {
          ...peer,
          health: 'UNKNOWN' as InterfaceHealth,
          latencyMs: null,
          checkedAt: null,
          detail: 'not configured',
        };
      }
      const started = Date.now();
      try {
        const res = await fetchImpl(`${peer.baseUrl}/health`, {
          method: 'GET',
          signal: AbortSignal.timeout(timeoutMs),
        });
        const checkedAt = new Date().toISOString();
        if (res.ok) {
          return {
            ...peer,
            health: 'LIVE',
            latencyMs: Date.now() - started,
            checkedAt,
            detail: 'health ok',
          };
        }
        return {
          ...peer,
          health: 'DARK',
          latencyMs: Date.now() - started,
          checkedAt,
          detail: `health HTTP ${res.status}`,
        };
      } catch {
        return {
          ...peer,
          health: 'DARK',
          latencyMs: Date.now() - started,
          checkedAt: new Date().toISOString(),
          detail: 'probe failed',
        };
      }
    }),
  );
}

export function defaultNodeEndpoints(origin?: string): NodeEndpoint[] {
  const localOrigin = origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  const primaryUrl = localOrigin || 'http://127.0.0.1:3001';
  return [
    {
      tier: 'PRIMARY_CYBERTRONIA',
      label: 'Cybertronia (Primary Node)',
      baseUrl: primaryUrl.replace(/\/$/, ''),
    },
    {
      tier: 'FAILOVER_VPS_HUB',
      label: 'VPS Hub (100.110.180.18 Failover)',
      baseUrl: 'http://100.110.180.18:3001',
    },
  ];
}

export async function probeHybridEndpoints(
  endpoints: NodeEndpoint[] = defaultNodeEndpoints(),
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 450,
): Promise<HybridSyncResolution> {
  for (const ep of endpoints) {
    const started = Date.now();
    try {
      const res = await fetchImpl(`${ep.baseUrl}/health`, {
        method: 'GET',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        return {
          tier: ep.tier,
          activeBaseUrl: ep.baseUrl,
          label: ep.label,
          latencyMs: Date.now() - started,
          checkedAt: new Date().toISOString(),
        };
      }
    } catch {
      // Probe next tier in failover order
    }
  }
  return {
    tier: 'OFFLINE_EDGE',
    activeBaseUrl: null,
    label: 'Offline Edge (JEV_OMEGA WebLLM + Service Worker)',
    latencyMs: null,
    checkedAt: new Date().toISOString(),
  };
}

export async function fetchVpsMaxState(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<VpsMaxStateSummary> {
  const res = await fetchImpl(`${baseUrl}/v1/vpsmax/state`);
  if (!res.ok) throw new Error(`VPSMAX_STATE_HTTP_${res.status}`);
  return (await res.json()) as VpsMaxStateSummary;
}

export async function fetchMultiVoicePersonas(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ startupKnight: string; middleware: string; personas: MultiVoicePersonaSummary[] }> {
  const res = await fetchImpl(`${baseUrl}/v1/multivoice/personas`);
  if (!res.ok) throw new Error(`MULTIVOICE_PERSONAS_HTTP_${res.status}`);
  return (await res.json()) as {
    startupKnight: string;
    middleware: string;
    personas: MultiVoicePersonaSummary[];
  };
}

export async function invokeMultiVoiceRoute(
  baseUrl: string,
  payload: { input: string; knightId?: string; billSafeOnly?: boolean },
  fetchImpl: typeof fetch = fetch,
): Promise<MultiVoiceRouteResponse> {
  const res = await fetchImpl(`${baseUrl}/v1/multivoice/route`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`MULTIVOICE_ROUTE_HTTP_${res.status}`);
  return (await res.json()) as MultiVoiceRouteResponse;
}
