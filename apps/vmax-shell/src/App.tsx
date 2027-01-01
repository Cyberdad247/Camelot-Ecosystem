// SPDX-License-Identifier: MIT
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BloodCatalogPanel } from './components/BloodCatalogPanel';
import { BrowserPreviewPanel } from './components/BrowserPreviewPanel';
import { CommandConsole } from './components/CommandConsole';
import { EdgeCommandPanel } from './components/EdgeCommandPanel';
import { HtmxIsland } from './components/HtmxIsland';
import { InterfaceOverview } from './components/InterfaceOverview';
import { LaptopPeerPanel } from './components/LaptopPeerPanel';
import { OmarchyPanel } from './components/OmarchyPanel';
import { captureBrowserPage } from './lib/browserPreview';
import {
  type HybridSyncResolution,
  type MultiVoicePersonaSummary,
  type MultiVoiceRouteResponse,
  type VpsMaxStateSummary,
  fetchMultiVoicePersonas,
  fetchVpsMaxState,
  invokeMultiVoiceRoute,
  probeFederatedPeers,
  probeHybridEndpoints,
} from './lib/hybridSync';
import {
  INTERFACE_ENDPOINTS,
  INTERFACE_SCHEMA_VERSION,
  type InterfaceNodeStatus,
  type InterfacePeer,
} from './lib/interfaceContract';
import {
  type OmarchySnapshot,
  buildBaselineOmarchySnapshot,
  fetchOmarchySnapshot,
} from './lib/omarchy';
import { detectEdgeComputeCapabilities } from './lib/webgpuEdge';
import {
  type WebMcpRegistrationResult,
  createGatedWebMcpTool,
  registerCamelotWebMcpTools,
} from './lib/webmcp';

type ShellTab = 'interface' | 'vpsmax' | 'multivoice' | 'htmx' | 'omarchy' | 'edge';

const HTMX_PANELS = [
  { label: 'Dashboard', endpoint: '/htmx/dashboard' },
  { label: 'Knights', endpoint: '/htmx/knights' },
  { label: 'World Tree', endpoint: '/htmx/worldtree' },
  { label: 'Excalibur', endpoint: '/htmx/excalibur' },
  { label: 'RiskGuard HITL', endpoint: '/htmx/excalibur/riskguard' },
] as const;

export function App() {
  const [tab, setTab] = useState<ShellTab>('interface');
  const [sync, setSync] = useState<HybridSyncResolution | null>(null);
  const [vpsState, setVpsState] = useState<VpsMaxStateSummary | null>(null);
  const [peers, setPeers] = useState<InterfacePeer[]>([]);
  const [nodeStatus, setNodeStatus] = useState<InterfaceNodeStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [personas, setPersonas] = useState<MultiVoicePersonaSummary[]>([]);
  const [voiceInput, setVoiceInput] = useState('Sir Helios run Cybertronia health check');
  const [billSafeOnly, setBillSafeOnly] = useState(true);
  const [voiceResult, setVoiceResult] = useState<MultiVoiceRouteResponse | null>(null);
  const [htmxEndpoint, setHtmxEndpoint] = useState<string>(HTMX_PANELS[0].endpoint);
  const [webMcpStatus, setWebMcpStatus] = useState<WebMcpRegistrationResult | null>(null);
  const [omarchySnapshot, setOmarchySnapshot] = useState<OmarchySnapshot>(() =>
    buildBaselineOmarchySnapshot(false),
  );

  const edgeCaps = useMemo(() => detectEdgeComputeCapabilities(), []);

  const refreshMesh = useCallback(async () => {
    const resolved = await probeHybridEndpoints();
    setSync(resolved);

    const federatedPeers = await probeFederatedPeers();

    if (!resolved.activeBaseUrl) {
      setVpsState(null);
      setPersonas([]);
      setNodeStatus(null);
      setStatusError('no active endpoint');
      setPeers([
        ...federatedPeers,
        {
          kind: 'vps-hub',
          label: 'VPS Hub',
          baseUrl: 'http://100.110.180.18:3001',
          health: 'DARK',
          latencyMs: null,
          checkedAt: new Date().toISOString(),
          detail: 'Cybertronia and VPS Hub probes failed',
        },
      ]);
      return;
    }

    const [vpsRes, mvRes, omarchyRes] = await Promise.allSettled([
      fetchVpsMaxState(resolved.activeBaseUrl),
      fetchMultiVoicePersonas(resolved.activeBaseUrl),
      fetchOmarchySnapshot(resolved.activeBaseUrl, resolved.tier === 'FAILOVER_VPS_HUB'),
    ]);
    if (vpsRes.status === 'fulfilled') setVpsState(vpsRes.value);
    if (mvRes.status === 'fulfilled') setPersonas(mvRes.value.personas);
    if (omarchyRes.status === 'fulfilled') setOmarchySnapshot(omarchyRes.value);

    let hubHealth: InterfacePeer['health'] = 'UNKNOWN';
    let hubDetail = 'hub state not requested';
    if (vpsRes.status === 'fulfilled') {
      hubHealth = resolved.tier === 'PRIMARY_CYBERTRONIA' ? 'LIVE' : 'DEGRADED';
      hubDetail = `authority epoch ${vpsRes.value.authorityEpoch}, sync ${vpsRes.value.syncSequence}`;
    } else {
      hubHealth = resolved.tier === 'FAILOVER_VPS_HUB' ? 'DEGRADED' : 'UNKNOWN';
      hubDetail = 'hub state fetch failed';
    }
    setPeers([
      ...federatedPeers,
      {
        kind: 'vps-hub',
        label: 'VPS Hub',
        baseUrl: 'http://100.110.180.18:3001',
        health: hubHealth,
        latencyMs: null,
        checkedAt: new Date().toISOString(),
        detail: hubDetail,
      },
    ]);

    try {
      const statusRes = await fetch(`${resolved.activeBaseUrl}${INTERFACE_ENDPOINTS.status}`, {
        method: 'GET',
        signal: AbortSignal.timeout(800),
      });
      if (!statusRes.ok) {
        setNodeStatus(null);
        setStatusError(`HTTP ${statusRes.status}`);
        return;
      }
      const data = (await statusRes.json()) as Partial<InterfaceNodeStatus>;
      if (data.schemaVersion === INTERFACE_SCHEMA_VERSION && data.nodeId === 'cybertronia') {
        setNodeStatus(data as InterfaceNodeStatus);
        setStatusError(null);
      } else {
        setNodeStatus(null);
        setStatusError('unexpected status schema');
      }
    } catch (err) {
      setNodeStatus(null);
      setStatusError(err instanceof Error ? err.message : 'status fetch failed');
    }
  }, []);

  useEffect(() => {
    void refreshMesh();
  }, [refreshMesh]);

  useEffect(() => {
    const reg = registerCamelotWebMcpTools([
      createGatedWebMcpTool({
        name: 'camelot.interface_status',
        description:
          'Read Cybertronia interface node status, local services, RAM, and CloudBrain tiers',
        target: 'cybertronia',
        action: 'health.check',
        riskClass: 'read_only',
        execute: async () =>
          nodeStatus ?? {
            schemaVersion: INTERFACE_SCHEMA_VERSION,
            nodeId: 'cybertronia',
            health: 'UNKNOWN',
            offline: true,
          },
      }),
      createGatedWebMcpTool({
        name: 'camelot.interface_peers',
        description:
          'Read federated interface peer descriptors (laptop server, edge command center, VPS Hub)',
        target: 'cybertronia',
        action: 'mesh.probe',
        riskClass: 'read_only',
        execute: async () => ({ peers }),
      }),
      {
        name: 'camelot.vpsmax_state',
        description: 'Inspect live Camelot VPSMAX hub state & Tailscale mesh nodes',
        middleware: 'ANYA_OMEGA_L7_GATE',
        readOnly: true,
        execute: async () => vpsState ?? { offline: true },
      },
      {
        name: 'camelot.route_multivoice',
        description: 'Route an utterance through the Multi-Voice Persona Router',
        middleware: 'ANYA_OMEGA_L7_GATE',
        readOnly: true,
        execute: async (args) => {
          if (!sync?.activeBaseUrl) return { offline: true, fallback: 'JEV_OMEGA' };
          return invokeMultiVoiceRoute(sync.activeBaseUrl, {
            input: String(args.input ?? ''),
            billSafeOnly: Boolean(args.billSafeOnly ?? true),
          });
        },
      },
      {
        name: 'camelot.switch_panel',
        description:
          'Switch active VMAX Ecosystem Shell panel (interface | vpsmax | multivoice | htmx | omarchy | edge)',
        middleware: 'ANYA_OMEGA_L7_GATE',
        readOnly: true,
        execute: async (args) => {
          const next = String(args.panel ?? 'interface') as ShellTab;
          setTab(next);
          return { activePanel: next };
        },
      },
      {
        name: 'camelot.omarchy_status',
        description:
          'Inspect Omarchy cgroup v2 slice budgets, Excalibur S26 Ultra profile, and proposal-only agent matrix',
        middleware: 'ANYA_OMEGA_L7_GATE',
        readOnly: true,
        execute: async () => omarchySnapshot,
      },
      createGatedWebMcpTool({
        name: 'camelot.browser_capture',
        description:
          'Capture a public web page as Markdown, text, links, metadata, or extracted JSON through the guarded browser adapter',
        target: 'cybertronia',
        action: 'browser.capture',
        riskClass: 'read_only',
        execute: async (args) => {
          if (!sync?.activeBaseUrl)
            return { offline: true, message: 'no active interface endpoint' };
          const mode = String(args.mode ?? 'markdown');
          if (mode === 'screenshot') {
            return { ok: false, message: 'Use the Browser Preview panel for screenshots.' };
          }
          if (!['markdown', 'text', 'html', 'links', 'metadata', 'extract'].includes(mode)) {
            return { ok: false, message: 'Unsupported capture mode.' };
          }
          const spec =
            args.spec && typeof args.spec === 'object' && !Array.isArray(args.spec)
              ? (args.spec as Record<string, unknown>)
              : undefined;
          return captureBrowserPage(sync.activeBaseUrl, {
            url: String(args.url ?? ''),
            mode: mode as 'markdown' | 'text' | 'html' | 'links' | 'metadata' | 'extract',
            spec,
            queueToCloudbrain: Boolean(args.queueToCloudbrain ?? false),
          });
        },
      }),
      {
        name: 'camelot.probe_nodes',
        description: 'Re-run hybrid Cybertronia -> VPS Hub failover probe',
        middleware: 'ANYA_OMEGA_L7_GATE',
        readOnly: true,
        execute: async () => {
          await refreshMesh();
          return { refreshed: true };
        },
      },
    ]);
    setWebMcpStatus(reg);
  }, [nodeStatus, omarchySnapshot, peers, refreshMesh, sync?.activeBaseUrl, vpsState]);

  const handleVoiceRoute = async () => {
    if (!sync?.activeBaseUrl || !voiceInput.trim()) return;
    const routed = await invokeMultiVoiceRoute(sync.activeBaseUrl, {
      input: voiceInput,
      billSafeOnly,
    });
    setVoiceResult(routed);
  };

  const laptopPeer: InterfacePeer = peers.find((peer) => peer.kind === 'laptop-server') ?? {
    kind: 'laptop-server',
    label: 'Laptop Server',
    baseUrl: null,
    health: 'UNKNOWN',
    latencyMs: null,
    checkedAt: null,
    detail: 'probing',
  };
  const edgePeer: InterfacePeer = peers.find((peer) => peer.kind === 'edge-command-center') ?? {
    kind: 'edge-command-center',
    label: 'Edge Command Center',
    baseUrl: null,
    health: 'UNKNOWN',
    latencyMs: null,
    checkedAt: null,
    detail: 'probing',
  };

  return (
    <div className="shell">
      <header className="hud">
        <div className="hud-brand">
          <span className="gold-tag">CAMELOT-OS VMAX · PWA ECOSYSTEM SHELL</span>
          <h1>CYBERTRONIA SOVEREIGN NODE</h1>
        </div>
        <div className="hud-metrics">
          <span className="pill pill-gold">KNIGHT: SIR_HELIOS</span>
          <span className="pill pill-cyan">GATE: ANYA_OMEGA_L7</span>
          <span className={`pill pill-${sync?.tier === 'OFFLINE_EDGE' ? 'offline' : 'live'}`}>
            {sync
              ? `${sync.tier}${sync.latencyMs !== null ? ` (${sync.latencyMs}ms)` : ''}`
              : 'PROBING...'}
          </span>
          {vpsState && (
            <span className="pill">
              RAM {vpsState.ramGovernance.hostUsedMb}/{vpsState.ramGovernance.hostTotalMb} MB
            </span>
          )}
          <button type="button" className="btn-secondary" onClick={() => void refreshMesh()}>
            Re-Probe Mesh
          </button>
        </div>
      </header>

      <nav className="tabs" aria-label="VMAX Ecosystem Shell Navigation">
        <button
          type="button"
          className={tab === 'interface' ? 'tab active' : 'tab'}
          onClick={() => setTab('interface')}
        >
          Interface Node
        </button>
        <button
          type="button"
          className={tab === 'vpsmax' ? 'tab active' : 'tab'}
          onClick={() => setTab('vpsmax')}
        >
          VPSMAX Mesh &amp; Nodes
        </button>
        <button
          type="button"
          className={tab === 'multivoice' ? 'tab active' : 'tab'}
          onClick={() => setTab('multivoice')}
        >
          Multi-Voice Persona Router
        </button>
        <button
          type="button"
          className={tab === 'htmx' ? 'tab active' : 'tab'}
          onClick={() => setTab('htmx')}
        >
          HTMX Live Ops Islands
        </button>
        <button
          type="button"
          className={tab === 'omarchy' ? 'tab active' : 'tab'}
          onClick={() => setTab('omarchy')}
        >
          Omarchy &amp; Excalibur
        </button>
        <button
          type="button"
          className={tab === 'edge' ? 'tab active' : 'tab'}
          onClick={() => setTab('edge')}
        >
          WebGPU / WebLLM / WebMCP
        </button>
      </nav>

      <main className="content">
        {tab === 'interface' && (
          <div className="stack">
            <InterfaceOverview
              sync={sync}
              vpsState={vpsState}
              peers={peers}
              nodeStatus={nodeStatus}
              statusError={statusError}
            />
            <section className="grid">
              <LaptopPeerPanel
                peer={laptopPeer}
                onOpenCommandConsole={() =>
                  document
                    .getElementById('interface-command-console')
                    ?.scrollIntoView({ behavior: 'smooth' })
                }
              />
              <EdgeCommandPanel
                peer={edgePeer}
                onOpenCommandConsole={() =>
                  document
                    .getElementById('interface-command-console')
                    ?.scrollIntoView({ behavior: 'smooth' })
                }
              />
            </section>
            <BrowserPreviewPanel baseUrl={sync?.activeBaseUrl ?? null} />
            <BloodCatalogPanel baseUrl={sync?.activeBaseUrl ?? null} />
            <CommandConsole baseUrl={sync?.activeBaseUrl ?? null} />
          </div>
        )}

        {tab === 'vpsmax' && (
          <section className="grid">
            <article className="card">
              <span className="eyebrow">HYBRID TOPOLOGY</span>
              <h2>{sync?.label ?? 'Probing Cybertronia -> VPS Hub...'}</h2>
              <p className="muted">
                Active Endpoint: <code>{sync?.activeBaseUrl ?? 'OFFLINE_EDGE'}</code>
              </p>
              {vpsState && (
                <div className="kv-grid">
                  <div>
                    <span>Authority Epoch</span>
                    <strong>{vpsState.authorityEpoch}</strong>
                  </div>
                  <div>
                    <span>Sync Sequence</span>
                    <strong>{vpsState.syncSequence}</strong>
                  </div>
                  <div>
                    <span>Reconcile State</span>
                    <strong>{vpsState.reconcileState}</strong>
                  </div>
                  <div>
                    <span>Node / Server Ceiling</span>
                    <strong>
                      {vpsState.ramGovernance.nodeCeilingMb} /{' '}
                      {vpsState.ramGovernance.serverCeilingMb} MB
                    </strong>
                  </div>
                </div>
              )}
            </article>

            <article className="card">
              <span className="eyebrow">TAILSCALE MESH INVENTORY</span>
              <h3>{vpsState?.nodes.length ?? 0} Registered Nodes</h3>
              <ul className="node-list">
                {(vpsState?.nodes ?? []).map((node) => (
                  <li key={node.id}>
                    <strong>{node.name}</strong> <code>{node.ip}</code>
                    <span className="muted"> — {node.role}</span>
                  </li>
                ))}
              </ul>
            </article>
          </section>
        )}

        {tab === 'multivoice' && (
          <section className="grid">
            <article className="card">
              <span className="eyebrow">MULTI-VOICE PERSONA ROUTER (/v1/multivoice)</span>
              <h2>Route Intent</h2>
              <div className="form-row">
                <input
                  type="text"
                  value={voiceInput}
                  onChange={(e) => setVoiceInput(e.target.value)}
                  placeholder="Address a Knight or issue a runic intent..."
                />
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={billSafeOnly}
                    onChange={(e) => setBillSafeOnly(e.target.checked)}
                  />
                  billSafeOnly
                </label>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => void handleVoiceRoute()}
                >
                  Route
                </button>
              </div>
              {voiceResult && (
                <pre className="code-box">{JSON.stringify(voiceResult, null, 2)}</pre>
              )}
            </article>

            <article className="card">
              <span className="eyebrow">ACTIVE KNIGHT VOICE REGISTRY</span>
              <h3>{personas.length} Personas Loaded</h3>
              <ul className="node-list">
                {personas.map((p) => (
                  <li key={p.knightId}>
                    <strong>{p.displayName}</strong> (<code>{p.voice.preferredLocalEngine}</code>,{' '}
                    {p.voice.billSafe ? 'bill-safe' : 'cloud'})
                  </li>
                ))}
              </ul>
            </article>
          </section>
        )}

        {tab === 'htmx' && (
          <div className="stack">
            <div className="row-actions">
              {HTMX_PANELS.map((panel) => (
                <button
                  key={panel.endpoint}
                  type="button"
                  className={htmxEndpoint === panel.endpoint ? 'btn-primary' : 'btn-secondary'}
                  onClick={() => setHtmxEndpoint(panel.endpoint)}
                >
                  {panel.label}
                </button>
              ))}
            </div>
            <HtmxIsland
              baseUrl={sync?.activeBaseUrl ?? null}
              endpoint={htmxEndpoint}
              title={`Bifrost ${htmxEndpoint}`}
            />
          </div>
        )}

        {tab === 'omarchy' && (
          <OmarchyPanel snapshot={omarchySnapshot} onRefresh={() => void refreshMesh()} />
        )}

        {tab === 'edge' && (
          <section className="grid">
            <article className="card">
              <span className="eyebrow">WEBGPU + LAZY WEBLLM (JEV_OMEGA)</span>
              <h2>{edgeCaps.recommendedTier}</h2>
              <p className="muted">{edgeCaps.note}</p>
              <div className="kv-grid">
                <div>
                  <span>WebGPU</span>
                  <strong>{edgeCaps.webGpuAvailable ? 'AVAILABLE' : 'FALLBACK'}</strong>
                </div>
                <div>
                  <span>Device Memory</span>
                  <strong>
                    {edgeCaps.deviceMemoryGb ? `${edgeCaps.deviceMemoryGb} GB` : 'Unknown'}
                  </strong>
                </div>
                <div>
                  <span>WebLLM Eligible</span>
                  <strong>{edgeCaps.webLlmEligible ? 'YES (OPT-IN)' : 'GATED'}</strong>
                </div>
              </div>
            </article>

            <article className="card">
              <span className="eyebrow">WEBMCP SURFACE (navigator.modelContext)</span>
              <h2>{webMcpStatus?.supported ? 'LIVE REGISTERED' : 'STANDBY (FALLBACK)'}</h2>
              <p className="muted">
                Registered {webMcpStatus?.registeredCount ?? 0} typed tools under{' '}
                <code>ANYA_OMEGA_L7_GATE</code>:
              </p>
              <ul className="node-list">
                {(webMcpStatus?.toolNames ?? []).map((name) => (
                  <li key={name}>
                    <code>{name}</code>
                  </li>
                ))}
              </ul>
            </article>
          </section>
        )}
      </main>
    </div>
  );
}
