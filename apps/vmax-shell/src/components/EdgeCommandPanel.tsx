// SPDX-License-Identifier: MIT
// Edge command center federated peer panel (T12).

import type { InterfaceHealth, InterfacePeer } from '../lib/interfaceContract';

export interface EdgeCommandPanelProps {
  peer: InterfacePeer;
  onOpenCommandConsole?: () => void;
}

function healthClass(health: InterfaceHealth): string {
  if (health === 'LIVE') return 'live';
  if (health === 'DARK') return 'dark';
  if (health === 'DEGRADED') return 'degraded';
  return 'unknown';
}

export function EdgeCommandPanel({ peer, onOpenCommandConsole }: EdgeCommandPanelProps) {
  return (
    <article className="card">
      <span className="eyebrow">EDGE COMMAND CENTER PEER</span>
      <div className="card-header">
        <h3>{peer.label}</h3>
        <span className={`pill pill-${healthClass(peer.health)}`}>{peer.health}</span>
      </div>
      <div className="kv-grid">
        <div>
          <span>Endpoint</span>
          <strong>{peer.baseUrl ?? 'not configured'}</strong>
        </div>
        <div>
          <span>Latency</span>
          <strong>{peer.latencyMs === null ? 'n/a' : `${peer.latencyMs} ms`}</strong>
        </div>
        <div>
          <span>Last Checked</span>
          <strong>{peer.checkedAt ?? 'never'}</strong>
        </div>
        <div>
          <span>RAM Ceiling</span>
          <strong>4096 MB node</strong>
        </div>
      </div>
      <p className="muted">
        {peer.detail ?? 'No probe detail yet.'} S26 Excalibur command center: voice orb, uplink, and
        mobile edge routes. High-risk actions require HITL approval.
      </p>
      {onOpenCommandConsole && (
        <button type="button" className="btn-secondary" onClick={onOpenCommandConsole}>
          Open Command Console
        </button>
      )}
    </article>
  );
}
