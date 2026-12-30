// SPDX-License-Identifier: MIT

export interface BifrostHealth {
  status: string;
  clients: number;
  helios: boolean;
}

export interface BifrostTenant {
  realm: string;
  name: string;
  tier: 'shared' | 'sovereign';
  ramCeilingMb: number;
  activeCartridges: string[];
  currentRamMb: number;
  keyConfigured: boolean;
  createdAt: string;
  updatedAt: string;
}

const DEFAULT_BIFROST_URL = 'http://127.0.0.1:3001';

export function getBifrostBaseUrl(): string {
  const envUrl = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_BIFROST_URL;
  return envUrl?.trim() || DEFAULT_BIFROST_URL;
}

function authHeaders(operatorToken?: string): HeadersInit {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const token =
    operatorToken ??
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_OPERATOR_TOKEN;
  if (token) {
    headers['x-operator-token'] = token;
  }
  return headers;
}

export async function fetchBifrostHealth(): Promise<BifrostHealth | null> {
  try {
    const res = await fetch(`${getBifrostBaseUrl()}/health`, { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as BifrostHealth;
  } catch {
    return null;
  }
}

export async function fetchTenants(operatorToken?: string): Promise<BifrostTenant[] | null> {
  try {
    const res = await fetch(`${getBifrostBaseUrl()}/v1/tenants`, {
      headers: authHeaders(operatorToken),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { tenants?: BifrostTenant[] };
    return Array.isArray(data.tenants) ? data.tenants : null;
  } catch {
    return null;
  }
}

export async function syncTenantCartridges(
  realm: string,
  cartridges: string[],
  operatorToken?: string,
): Promise<{ tenant: BifrostTenant; evicted: string[] } | null> {
  try {
    const res = await fetch(
      `${getBifrostBaseUrl()}/v1/tenants/${encodeURIComponent(realm)}/cartridges`,
      {
        method: 'PUT',
        headers: authHeaders(operatorToken),
        body: JSON.stringify({ cartridges }),
      },
    );
    if (!res.ok) return null;
    return (await res.json()) as { tenant: BifrostTenant; evicted: string[] };
  } catch {
    return null;
  }
}

export async function provisionTenant(
  input: { realm: string; name: string; tier: 'shared' | 'sovereign'; ramCeilingMb?: number },
  operatorToken?: string,
): Promise<BifrostTenant | null> {
  try {
    const res = await fetch(`${getBifrostBaseUrl()}/v1/tenants`, {
      method: 'POST',
      headers: authHeaders(operatorToken),
      body: JSON.stringify(input),
    });
    if (!res.ok) return null;
    return (await res.json()) as BifrostTenant;
  } catch {
    return null;
  }
}

export async function rotateTenantKey(
  realm: string,
  operatorToken?: string,
): Promise<{ realm: string; keyConfigured: boolean; rotatedAt: string } | null> {
  try {
    const res = await fetch(
      `${getBifrostBaseUrl()}/v1/tenants/${encodeURIComponent(realm)}/rotate-key`,
      {
        method: 'POST',
        headers: authHeaders(operatorToken),
      },
    );
    if (!res.ok) return null;
    return (await res.json()) as { realm: string; keyConfigured: boolean; rotatedAt: string };
  } catch {
    return null;
  }
}
