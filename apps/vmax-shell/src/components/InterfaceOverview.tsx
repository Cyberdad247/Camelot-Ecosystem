// SPDX-License-Identifier: MIT
// Interface node overview (T10): local services, RAM ceiling, CloudBrain tiers.

import type { HybridSyncResolution, VpsMaxStateSummary } from '../lib/hybridSync';
import type { InterfaceHealth, InterfaceNodeStatus, InterfacePeer } from '../lib/interfaceContract';
import { INTERFACE_RAM_LIMITS } from '../lib/interfaceContract';
import { classifyRamUsage } from '../lib/resourceGuard';

export interface InterfaceOverviewProps {
  sync: HybridSyncResolution | null;
  vpsState: VpsMaxStateSummary | null;
  peers: InterfacePeer[];
  nodeStatus: InterfaceNodeStatus | null;
  statusError: string | null;
}

function healthClass(health: InterfaceHealth): string {
  if (health === 'LIVE') return 'live';
  if (health === 'DARK') return 'dark';
  if (health === 'DEGRADED') return 'degraded';
  return 'unknown';
}

export function InterfaceOverview({
  sync,
  vpsState,
  peers,
  nodeStatus,
  statusError,
}: InterfaceOverviewProps) {
  const localHealth: InterfaceHealth =
    nodeStatus?.health ??
    (sync === null ? 'UNKNOWN' : sync.tier === 'OFFLINE_EDGE' ? 'DARK' : 'DEGRADED');
  const ramUsedMb = nodeStatus?.ram.usedMb ?? null;
  const ram = classifyRamUsage(ramUsedMb, 'node');
  const cloudbrain = nodeStatus?.cloudbrain ?? {
    l1: 'UNKNOWN' as InterfaceHealth,
    l2: 'UNKNOWN' as InterfaceHealth,
    l3: 'UNKNOWN' as InterfaceHealth,
    l4: 'UNKNOWN' as InterfaceHealth,
  };
  const services = nodeStatus?.services ?? [];
  const vpsPeer = peers.find((peer) => peer.kind === 'vps-hub');

  return (
    <section className="grid">
      <article className="card">
        <span className="eyebrow">INTERFACE NODE OVERVIEW</span>
        <h2>Cybertronia Control Plane</h2>
        <p className="muted">
          Active authority tier: <code>{sync?.tier ?? 'PROBING'}</code>
          {' · '}
          Endpoint: <code>{sync?.activeBaseUrl ?? 'OFFLINE_EDGE'}</code>
        </p>
        <div className="kv-grid">
          <div>
            <span>Local Interface Health</span>
            <strong>
              <span className={`pill pill-${healthClass(localHealth)}`}>{localHealth}</span>
            </strong>
          </div>
          <div>
            <span>Last Status Check</span>
            <strong>{nodeStatus?.generatedAt ?? 'not available'}</strong>
          </div>
          <div>
            <span>Node RAM / Ceiling</span>
            <strong>
              {ram.usedMb === null ? 'UNKNOWN' : `${ram.usedMb} MB`} /{' '}
              {INTERFACE_RAM_LIMITS.nodeCeilingMb} MB
            </strong>
          </div>
          <div>
            <span>Server Ceiling</span>
            <strong>{INTERFACE_RAM_LIMITS.serverCeilingMb} MB (VPS Hub only)</strong>
          </div>
          <div>
            <span>RAM Health</span>
            <strong>
              <span className={`pill pill-${healthClass(ram.health)}`}>{ram.health}</span>
            </strong>
          </div>
          <div>
            <span>Federated Peers Configured</span>
            <strong>
              {peers.filter((peer) => peer.baseUrl).length} / {peers.length}
            </strong>
          </div>
        </div>
        {ram.trimRecommended.length > 0 && (
          <p className="muted">
            Trim optional lanes in order: <code>{ram.trimRecommended.join(' → ')}</code>
          </p>
        )}
        {statusError && (
          <p className="muted">
            Interface status unavailable ({statusError}) — showing local probe fallback.
          </p>
        )}
        {vpsState && (
          <p className="muted">
            VPS Hub authority epoch <code>{vpsState.authorityEpoch}</code>, sync sequence{' '}
            <code>{vpsState.syncSequence}</code>, reconcile <code>{vpsState.reconcileState}</code>.
          </p>
        )}
        {vpsPeer && (
          <p className="muted">
            VPS Hub peer status: <code>{vpsPeer.health}</code>
            {vpsPeer.detail ? ` (${vpsPeer.detail})` : ''}
          </p>
        )}
      </article>

      <article className="card">
        <span className="eyebrow">CLOUDBRAIN 4-TIER CASCADE</span>
        <h3>Tier Health</h3>
        <div className="kv-grid">
          <div>
            <span>L1 Flash Cache</span>
            <strong>
              <span className={`pill pill-${healthClass(cloudbrain.l1)}`}>{cloudbrain.l1}</span>
            </strong>
          </div>
          <div>
            <span>L2 Vector Memory</span>
            <strong>
              <span className={`pill pill-${healthClass(cloudbrain.l2)}`}>{cloudbrain.l2}</span>
            </strong>
          </div>
          <div>
            <span>L3 Open-Notebook VFS</span>
            <strong>
              <span className={`pill pill-${healthClass(cloudbrain.l3)}`}>{cloudbrain.l3}</span>
            </strong>
          </div>
          <div>
            <span>L4 WorldTree CloudBrain</span>
            <strong>
              <span className={`pill pill-${healthClass(cloudbrain.l4)}`}>{cloudbrain.l4}</span>
            </strong>
          </div>
        </div>
        <p className="muted">
          L1 cache and L3 local tissue degrade locally. L2/L4 read through the VPS Hub. Missing tier
          data is shown as UNKNOWN, never LIVE.
        </p>
      </article>

      <article className="card">
        <span className="eyebrow">LOCAL ALWAYS-ON SERVICES</span>
        <h3>{services.length > 0 ? `${services.length} Services` : 'No Status Payload'}</h3>
        <ul className="node-list">
          {services.length === 0 && (
            <li className="muted">
              Service detail comes from /v1/interface/status after the gateway route is live.
            </li>
          )}
          {services.map((service) => (
            <li key={service.name}>
              <strong>{service.name}</strong>
              {service.port !== undefined ? <code> :{service.port}</code> : null}{' '}
              <span className={`pill pill-${healthClass(service.health)}`}>{service.health}</span>
              {service.reason ? <span className="muted"> — {service.reason}</span> : null}
            </li>
          ))}
        </ul>
      </article>
    </section>
  );
}
