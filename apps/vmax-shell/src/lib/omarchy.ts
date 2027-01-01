// SPDX-License-Identifier: MIT
// Omarchy Host cgroup v2 + Excalibur S26 Ultra Sentinel Telemetry (vMAX 3.1)

export interface OmarchySliceTelemetry {
  name: string;
  runtimePlane: 'RP1' | 'RP2/RP3' | 'RP4' | 'RP6';
  memoryMaxMb: number;
  memoryHighMb: number;
  memoryCurrentMb: number | null;
  tasks: number | null;
  status: 'HEALTHY' | 'PRESSURE' | 'BREACH' | 'OFFLINE_BASELINE';
}

export interface OmarchyAgentRoute {
  omarchyCmd: string;
  knightId: string;
  runtimePlane: string;
  canSelfAuthorize: false;
}

export interface OmarchySnapshot {
  source: 'live' | 'offline_baseline';
  checkedAt: string;
  hostRole: 'NODE_4GB' | 'HUB_8GB';
  ramCeilingMb: number;
  slices: OmarchySliceTelemetry[];
  excaliburMobile: {
    device: string;
    tailscaleIp: string;
    arch: 'aarch64';
    gpu: string;
    ramCeilingMb: number;
    rootfs: string;
  };
  agentMatrix: OmarchyAgentRoute[];
}

export const NODE_RAM_CEILING_MB = 4096;
export const HUB_RAM_CEILING_MB = 8192;
export const EXCALIBUR_MOBILE_RAM_CEILING_MB = 3584;

export const OMARCHY_AGENT_MATRIX: readonly OmarchyAgentRoute[] = [
  { omarchyCmd: 'hermes', knightId: 'HERMES_PRIME', runtimePlane: 'RP3', canSelfAuthorize: false },
  { omarchyCmd: 'helios', knightId: 'SIR_HELIOS', runtimePlane: 'RP3', canSelfAuthorize: false },
  { omarchyCmd: 'merlin', knightId: 'MERLIN_OMEGA', runtimePlane: 'RP4', canSelfAuthorize: false },
  { omarchyCmd: 'anya', knightId: 'ANYA_OMEGA', runtimePlane: 'RP1', canSelfAuthorize: false },
  { omarchyCmd: 'codex', knightId: 'SIR_CODEX', runtimePlane: 'RP3', canSelfAuthorize: false },
  {
    omarchyCmd: 'sentinel',
    knightId: 'SIR_SENTINEL',
    runtimePlane: 'RP1',
    canSelfAuthorize: false,
  },
  {
    omarchyCmd: 'excalibur',
    knightId: 'EXCALIBUR_MOBILE',
    runtimePlane: 'RP5',
    canSelfAuthorize: false,
  },
];

export function defaultOmarchySlices(isHub = false): OmarchySliceTelemetry[] {
  if (isHub) {
    return [
      {
        name: 'camelot-critical.slice',
        runtimePlane: 'RP1',
        memoryMaxMb: 1024,
        memoryHighMb: 768,
        memoryCurrentMb: null,
        tasks: null,
        status: 'OFFLINE_BASELINE',
      },
      {
        name: 'camelot-control.slice',
        runtimePlane: 'RP2/RP3',
        memoryMaxMb: 1536,
        memoryHighMb: 1280,
        memoryCurrentMb: null,
        tasks: null,
        status: 'OFFLINE_BASELINE',
      },
      {
        name: 'camelot-data.slice',
        runtimePlane: 'RP4',
        memoryMaxMb: 2560,
        memoryHighMb: 2048,
        memoryCurrentMb: null,
        tasks: null,
        status: 'OFFLINE_BASELINE',
      },
      {
        name: 'camelot-workers.slice',
        runtimePlane: 'RP6',
        memoryMaxMb: 2048,
        memoryHighMb: 1536,
        memoryCurrentMb: null,
        tasks: null,
        status: 'OFFLINE_BASELINE',
      },
    ];
  }

  return [
    {
      name: 'camelot-critical.slice',
      runtimePlane: 'RP1',
      memoryMaxMb: 512,
      memoryHighMb: 384,
      memoryCurrentMb: null,
      tasks: null,
      status: 'OFFLINE_BASELINE',
    },
    {
      name: 'camelot-control.slice',
      runtimePlane: 'RP2/RP3',
      memoryMaxMb: 768,
      memoryHighMb: 640,
      memoryCurrentMb: null,
      tasks: null,
      status: 'OFFLINE_BASELINE',
    },
    {
      name: 'camelot-data.slice',
      runtimePlane: 'RP4',
      memoryMaxMb: 1024,
      memoryHighMb: 896,
      memoryCurrentMb: null,
      tasks: null,
      status: 'OFFLINE_BASELINE',
    },
    {
      name: 'camelot-workers.slice',
      runtimePlane: 'RP6',
      memoryMaxMb: 1536,
      memoryHighMb: 1280,
      memoryCurrentMb: null,
      tasks: null,
      status: 'OFFLINE_BASELINE',
    },
  ];
}

export function validateLaw03SliceBudget(
  slices: readonly OmarchySliceTelemetry[],
  isHub = false,
): boolean {
  const ceiling = isHub ? HUB_RAM_CEILING_MB : NODE_RAM_CEILING_MB;
  const total = slices.reduce((sum, slice) => sum + slice.memoryMaxMb, 0);
  return total <= ceiling;
}

export function buildBaselineOmarchySnapshot(isHub = false): OmarchySnapshot {
  return {
    source: 'offline_baseline',
    checkedAt: new Date().toISOString(),
    hostRole: isHub ? 'HUB_8GB' : 'NODE_4GB',
    ramCeilingMb: isHub ? HUB_RAM_CEILING_MB : NODE_RAM_CEILING_MB,
    slices: defaultOmarchySlices(isHub),
    excaliburMobile: {
      device: 'Samsung Galaxy S26 Ultra',
      tailscaleIp: '100.106.246.126',
      arch: 'aarch64',
      gpu: 'Adreno 840 (Turnip/KGSL)',
      ramCeilingMb: EXCALIBUR_MOBILE_RAM_CEILING_MB,
      rootfs: 'omarchy-android',
    },
    agentMatrix: [...OMARCHY_AGENT_MATRIX],
  };
}

function parseMemoryMb(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const mbMatch = /^(\d+(?:\.\d+)?)\s*MB$/i.exec(trimmed);
  if (mbMatch) return Math.round(Number(mbMatch[1]));
  const bytesMatch = /^(\d+)\s*bytes$/i.exec(trimmed);
  if (bytesMatch) return Math.round(Number(bytesMatch[1]) / (1024 * 1024));
  return null;
}

export async function fetchOmarchySnapshot(
  baseUrl: string | null,
  isHub = false,
  fetchImpl: typeof fetch = fetch,
): Promise<OmarchySnapshot> {
  const baseline = buildBaselineOmarchySnapshot(isHub);
  if (!baseUrl) return baseline;

  try {
    const res = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/api/omarchy/status`, {
      cache: 'no-store',
    });
    if (!res.ok) return baseline;
    const raw = (await res.json()) as unknown;
    if (!Array.isArray(raw)) return baseline;

    const byName = new Map<string, Record<string, unknown>>();
    for (const item of raw) {
      if (
        item &&
        typeof item === 'object' &&
        typeof (item as { name?: unknown }).name === 'string'
      ) {
        byName.set((item as { name: string }).name, item as Record<string, unknown>);
      }
    }

    const slices: OmarchySliceTelemetry[] = baseline.slices.map((spec) => {
      const live = byName.get(spec.name);
      if (!live) return spec;
      const currentMb = parseMemoryMb(live.memory_use ?? live.memoryCurrentMb);
      const tasksRaw = Number(live.tasks);
      const tasks = Number.isFinite(tasksRaw) ? tasksRaw : null;
      let status: OmarchySliceTelemetry['status'] = 'HEALTHY';
      if (currentMb !== null) {
        if (currentMb > spec.memoryMaxMb) status = 'BREACH';
        else if (currentMb >= spec.memoryHighMb) status = 'PRESSURE';
      }
      return {
        ...spec,
        memoryCurrentMb: currentMb,
        tasks,
        status,
      };
    });

    return {
      ...baseline,
      source: 'live',
      checkedAt: new Date().toISOString(),
      slices,
    };
  } catch {
    return baseline;
  }
}
