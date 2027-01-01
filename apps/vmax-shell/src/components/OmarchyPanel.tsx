// SPDX-License-Identifier: MIT
import type { OmarchySnapshot } from '../lib/omarchy';

interface OmarchyPanelProps {
  snapshot: OmarchySnapshot;
  onRefresh: () => void;
}

export function OmarchyPanel({ snapshot, onRefresh }: OmarchyPanelProps) {
  return (
    <section className="grid">
      <article className="card">
        <span className="eyebrow">OMARCHY CGROUP V2 SLICES (GLOBAL LAW 03)</span>
        <h2>
          {snapshot.hostRole} · {snapshot.source === 'live' ? 'LIVE TELEMETRY' : 'OFFLINE BASELINE'}
        </h2>
        <p className="muted">
          Ceiling: <strong>{snapshot.ramCeilingMb} MB</strong> · Checked {snapshot.checkedAt}
        </p>
        <ul className="node-list">
          {snapshot.slices.map((slice) => (
            <li key={slice.name}>
              <code>{slice.name}</code> ({slice.runtimePlane}) —{' '}
              <strong>
                {slice.memoryCurrentMb !== null ? `${slice.memoryCurrentMb} MB` : 'baseline'} /{' '}
                {slice.memoryMaxMb} MB
              </strong>{' '}
              [{slice.status}]
            </li>
          ))}
        </ul>
        <button type="button" className="btn-secondary" onClick={onRefresh}>
          Refresh Omarchy Slices
        </button>
      </article>

      <article className="card">
        <span className="eyebrow">EXCALIBUR OMARCHY-ANDROID SENTINEL</span>
        <h2>{snapshot.excaliburMobile.device}</h2>
        <div className="kv-grid">
          <div>
            <span>Tailscale IP</span>
            <strong>{snapshot.excaliburMobile.tailscaleIp}</strong>
          </div>
          <div>
            <span>Architecture</span>
            <strong>{snapshot.excaliburMobile.arch}</strong>
          </div>
          <div>
            <span>GPU Path</span>
            <strong>{snapshot.excaliburMobile.gpu}</strong>
          </div>
          <div>
            <span>Mobile RAM Cap</span>
            <strong>{snapshot.excaliburMobile.ramCeilingMb} MB</strong>
          </div>
        </div>
      </article>

      <article className="card">
        <span className="eyebrow">OMARCHY → KNIGHT MATRIX (PROPOSAL-ONLY)</span>
        <h2>{snapshot.agentMatrix.length} Bound Commands</h2>
        <p className="muted">
          All Omarchy CLI routes are strictly proposal-only (<code>canSelfAuthorize=false</code>)
          and require RP1 Sentinel leases for consequential effects.
        </p>
        <ul className="node-list">
          {snapshot.agentMatrix.map((route) => (
            <li key={route.omarchyCmd}>
              <code>omarchy {route.omarchyCmd}</code> → <strong>{route.knightId}</strong> (
              {route.runtimePlane})
            </li>
          ))}
        </ul>
      </article>
    </section>
  );
}
