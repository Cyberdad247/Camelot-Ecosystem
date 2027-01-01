// SPDX-License-Identifier: MIT

import { randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { SovereignDB } from './db/SovereignDB';
import { createFrontierMuseRouter } from './frontier_muse';
import { SWARM_EVENTS, publishHermes } from './hermes';
import htmxRouter, { setHtmxInterfaceProviders } from './htmx_router';
import {
  type InferenceExecutionRequest,
  createDefaultOmniRouter,
  createEnvironmentNineRouterAdapter,
  createInferenceRequestId,
} from './inference';
import { createInterfaceBloodCatalogRouter } from './interfaceBloodCatalog';
import { createInterfaceBrowserClient, createInterfaceBrowserRouter } from './interfaceBrowser';
import { createInterfaceCloudBrain } from './interfaceCloudbrain';
import { createInterfaceOutbox } from './interfaceOutbox';
import {
  buildInterfaceNodeStatus,
  buildInterfacePeers,
  createInterfaceRouter,
} from './interface_router';
import { issueSignedAction } from './issuance';
import { MicrocubicMatrix } from './microcubic';
import { createMultiVoicePersonaRouter } from './multivoice_persona_router';
import { type Command, parseCommand } from './nlp';
import { createOasisRouter } from './oasis_holon_adapter';
import { routeOmniVoice } from './omniVoice';
import { OperatorAccess } from './operator-auth';
import { createOperatorBff } from './operator/bff';
import { InMemoryEventStore } from './operator/receipts';
import { issueLease, verifyManifest } from './operator/sentinel';
import { type RouteOutcome, route } from './router';
import { SignatureError, verifyActionSignature, verifyWebhookSignature } from './security';
import { createSmsGatewayRouter } from './sms_gateway_adapter';
import { applyCommand, setOmniVoiceTelemetry, setRouteTelemetry, snapshot, state } from './state';
import {
  TenantRegistry,
  createPrismaTenantAdapter,
  createTenantRouter,
  namespaceTopic,
  normalizeRealm,
} from './tenants';
import { runEcosystemTriage } from './triage';
import { createVpsMaxHubRouter } from './vpsmax_hub';
import { WhiteLabelEnterpriseGenerator, createWhiteLabelRouter } from './whitelabel/generator';
import {
  OpenNotebookMemoryCiCd,
  WorldTreeLivingOptimizer,
  createEnvironmentWorldTreeCascade,
  createWorldTreeRouter,
} from './worldtree';

// WebSocket carrying the heartbeat flag and HiveIDE/VFS topic subscriptions.
interface LiveSocket extends WebSocket {
  isAlive?: boolean;
  topics?: Set<string>;
}

// Backpressure ceiling per WS client (256 KiB): skip slow/stalled sockets
// instead of letting outbound frames bloat Node heap under Global Law 3.
const MAX_WS_BUFFERED_BYTES = 256 * 1024;
const MAX_TOPICS_PER_CLIENT = 32;

// Capture the raw body so the webhook route can verify its HMAC signature.
interface RawBodyRequest extends Request {
  rawBody?: string;
}

const PORT = Number(process.env.PORT) || 3001;
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET ?? '';
const MESH_TELEMETRY_TOKEN = process.env.BIFROST_MESH_TOKEN ?? '';

// The Helios/Swarm AI path is opt-in: it needs a Gemini key and makes live
// model calls. When disabled, the gateway runs purely on the deterministic NLP
// parser so it stays bootable and testable without any secrets.
const ENABLE_HELIOS = process.env.ENABLE_HELIOS === '1' || Boolean(process.env.GEMINI_API_KEY);

// Cap inbound frame size (16 KB) — commands are tiny; reject oversized payloads
// at the protocol layer to avoid unbounded JSON.parse work.
const MAX_WS_PAYLOAD = 16 * 1024;

const app = express();
const server = http.createServer(app);
const access = new OperatorAccess(
  process.env.OPERATOR_SESSION_TOKEN ?? '',
  (process.env.BIFROST_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
);
const wss = new WebSocketServer({
  noServer: true,
  maxPayload: MAX_WS_PAYLOAD,
  handleProtocols: (protocols) => (protocols.has('camelot.v1') ? 'camelot.v1' : false),
});
server.on('upgrade', (req, socket, head) => {
  const origin = req.headers.origin;
  const protocols = (req.headers['sec-websocket-protocol'] ?? '')
    .split(',')
    .map((value) => value.trim());
  const ticket = protocols.find((value) => value.startsWith('camelot-ticket.'))?.slice(15);
  const header = req.headers['x-operator-token'];
  const authorized = origin
    ? protocols.includes('camelot.v1') &&
      Boolean(ticket) &&
      access.consumeTicket(ticket ?? '', origin)
    : access.authorized(typeof header === 'string' ? header : undefined);
  if (!authorized) {
    socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

const requireOperator: express.RequestHandler = (req, res, next) => {
  if (!access.authorized(req.header('x-operator-token'))) {
    res.status(401).json({ error: 'UNAUTHORIZED' });
    return;
  }
  const origin = req.header('origin');
  if (origin && !access.allowedOrigin(origin)) {
    res.status(403).json({ error: 'ORIGIN_NOT_ALLOWED' });
    return;
  }
  next();
};

// Microcubic Matrix — each command runs in an isolated worker_threads microcube
// (Zero Docker). Cubes own DB side effects; this thread owns state + broadcast.
const matrix = new MicrocubicMatrix();
matrix.on('cube_collapsed', (event) => {
  if (event.success) {
    console.log(`cube ${event.taskId} collapsed → ${event.result.command.action}`);
  } else {
    console.error(`cube ${event.taskId} failed:`, event.error);
  }
});

app.use(
  express.json({
    limit: '64kb',
    verify: (req, _res, buf) => {
      (req as RawBodyRequest).rawBody = buf.toString('utf8');
    },
  }),
);

// ── Slice #2 Operator Console BFF ─────────────────────────────────────────
// Native, local-first decision service. Fixture mode (OPERATOR_FIXTURE_TASK)
// serves deterministic task data for the operator console; production data
// binding is additive (see docs/architecture/OPERATOR_CONSOLE_DESIGN.md §8).
const operatorStore = new InMemoryEventStore();
const operatorBff = createOperatorBff({
  store: operatorStore,
  verifyManifest,
  issueLease,
  now: () => new Date(),
  requiredEvidencePresent: (ref: string) => ref.startsWith('receipt://'),
  gideonVerdict: () => 'pass' as const,
  vfsEvidenceOk: () => true,
  broadcastWs: (envelope) => {
    const msg = JSON.stringify({ type: 'OPERATOR_EVIDENCE', payload: envelope });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(msg);
      }
    }
  },
});
app.use('/v1/operator', operatorBff);
app.use('/htmx', htmxRouter);
app.use('/v1/oasis', createOasisRouter());
app.use('/v1/sms', createSmsGatewayRouter());
app.use('/v1/muse', createFrontierMuseRouter());
app.use('/v1/multivoice', createMultiVoicePersonaRouter(requireOperator));
const tenantRegistry = new TenantRegistry();
if ((process.env.DATABASE_URL ?? '').startsWith('file:')) {
  void tenantRegistry.hydrate(createPrismaTenantAdapter()).catch((err) => {
    console.error('[Bifrost] tenant hydration skipped:', err);
  });
}
app.use('/v1/tenants', createTenantRouter(tenantRegistry, requireOperator));
app.use(
  '/v1/vpsmax',
  createVpsMaxHubRouter({
    requireOperator,
    getNodes: () => TAILSCALE_MESH_NODES,
  }),
);
const worldTreeCascade = createEnvironmentWorldTreeCascade();
const interfaceCloudbrain = createInterfaceCloudBrain({
  getCascadeStatus: () => worldTreeCascade.getStatus(),
});
const interfaceOutbox = createInterfaceOutbox();
app.use(
  '/v1/interface',
  createInterfaceRouter({
    cloudbrain: interfaceCloudbrain,
    requireOperator,
    enqueue: (input) => interfaceOutbox.enqueue(input),
    enqueueSync: (reason) => interfaceOutbox.enqueueSyncRequest(reason),
  }),
);
setHtmxInterfaceProviders(
  () => buildInterfaceNodeStatus({ cloudbrain: interfaceCloudbrain }),
  () => buildInterfacePeers(),
);
const interfaceBrowser = createInterfaceBrowserClient();
app.use(
  '/v1/interface/browser',
  createInterfaceBrowserRouter({
    client: interfaceBrowser,
    requireOperator,
    enqueue: (input) => interfaceOutbox.enqueue(input),
  }),
);
app.use('/v1/interface/blood', createInterfaceBloodCatalogRouter());
const sweepIntervalMs = Number.parseInt(process.env.WORLDTREE_SWEEP_INTERVAL_MS ?? '0', 10);
const worldTreeOptimizer = new WorldTreeLivingOptimizer(worldTreeCascade, {
  sweepIntervalMs: Number.isFinite(sweepIntervalMs) && sweepIntervalMs > 0 ? sweepIntervalMs : 0,
  onEvent: (eventType, payload) => {
    broadcastTopic('worldtree', JSON.stringify({ type: eventType, payload }));
  },
});
const cicdIntervalMs = Number.parseInt(process.env.WORLDTREE_CICD_INTERVAL_MS ?? '0', 10);
const worldTreeMemoryCiCd = new OpenNotebookMemoryCiCd(worldTreeCascade, worldTreeOptimizer, {
  intervalMs: Number.isFinite(cicdIntervalMs) && cicdIntervalMs > 0 ? cicdIntervalMs : 0,
  onEvent: (eventType, payload) => {
    broadcastTopic('worldtree', JSON.stringify({ type: eventType, payload }));
  },
});
app.use(
  '/v1/worldtree',
  createWorldTreeRouter(worldTreeCascade, {
    requireOperator,
    optimizer: worldTreeOptimizer,
    memoryCiCd: worldTreeMemoryCiCd,
    onEvent: (eventType, payload) => {
      broadcastTopic('worldtree', JSON.stringify({ type: eventType, payload }));
    },
  }),
);
const whiteLabelGenerator = new WhiteLabelEnterpriseGenerator(tenantRegistry, worldTreeCascade);
app.use(
  '/v1/whitelabel',
  createWhiteLabelRouter(whiteLabelGenerator, {
    requireOperator,
    onGenerated: (bundle) => {
      broadcastTopic(
        'vmax',
        JSON.stringify({
          type: 'VMAX_WHITELABEL_GENERATED',
          payload: {
            realm: bundle.realm,
            brandName: bundle.brandName,
            blueprintId: bundle.blueprintId,
            alexandriaSeal: bundle.alexandriaSeal,
          },
        }),
      );
    },
  }),
);

// ── Static Camelot-OS VMAX PWA Ecosystem Shell (Hybrid Approach 1+) ──
// Serves the Vite-built VMAX PWA bundle directly from Bifrost (:3001) on the
// same origin as /v1/* and /htmx/*, eliminating Next.js SSR RAM overhead on
// Cybertronia (8 GB host) and mirroring identically to vps-camelot-hub.
const VMAX_SHELL_DIST = path.resolve(__dirname, '../../vmax-shell/dist');
if (fs.existsSync(path.join(VMAX_SHELL_DIST, 'index.html'))) {
  app.use(express.static(VMAX_SHELL_DIST, { index: 'index.html', maxAge: '1h' }));
}

// ── Embedded Bifrost Empire Control Plane UI (/board) ──
// Serves the Vite-built apps/bifrost-board bundle on the same origin (:3001/board)
// with zero extra server processes or idle SSR RAM overhead.
const BIFROST_BOARD_DIST = path.resolve(__dirname, '../../bifrost-board/dist');
if (fs.existsSync(path.join(BIFROST_BOARD_DIST, 'index.html'))) {
  app.use('/board', express.static(BIFROST_BOARD_DIST, { index: 'index.html', maxAge: '1h' }));
}

// ── Canonical Tailscale Mesh Node Inventory ──
// Must agree with control_plane/infra/mesh_topology.py. `camelot-relay-modal`
// and `kba-services` were listed here and are absent from the tailnet entirely;
// the hub was missing. tests/test_mesh_topology_single_source.py guards this set.
export interface TailscaleMeshNode {
  id: string;
  name: string;
  aliases?: string[];
  ip: string;
  role: string;
  status: string;
  governingKnight?: string;
}

export const TAILSCALE_MESH_NODES: TailscaleMeshNode[] = [
  {
    id: 'cybertronia',
    name: 'cybertronia',
    ip: '100.118.224.52',
    role: 'Living Edge Node & Local VFS Cache (thin node under VPS Hub)',
    status: 'ACTIVE',
  },
  {
    id: 'vashawns-s26-ultra',
    name: 'vashawns-s26-ultra',
    ip: '100.106.246.126',
    role: 'Excalibur Command Center (Kinetic Mobile Sentinel)',
    status: 'ACTIVE',
  },
  {
    id: 'fothers-camelot',
    name: 'fothers-camelot',
    ip: '100.121.48.50',
    role: 'Windows Sovereign Secondary Node',
    status: 'ACTIVE',
  },
  {
    id: 'lakesha',
    name: 'lakesha',
    ip: '100.100.155.55',
    role: 'Lakisha Voice OS Host',
    status: 'ACTIVE',
  },
  {
    id: 'vps-camelot-hub',
    name: 'vps-camelot-hub',
    aliases: ['camelot-host', 'camelot_host'],
    ip: '100.110.180.18',
    role: 'Camelot-OS Hub & Control Plane (KVM563)',
    status: 'ACTIVE',
    governingKnight: 'HERMES_PRIME',
  },
  {
    id: 'macbook-pro-3',
    name: 'macbook-pro-3',
    ip: '100.113.101.43',
    role: 'macOS Workstation (exit node; role unconfirmed)',
    status: 'ACTIVE',
  },
  {
    id: 'motorola-moto-g-power',
    name: 'motorola-moto-g-power-5g---2024',
    ip: '100.89.129.105',
    role: 'Auxiliary Mobile Sentinel & Backup Telemetry Relay',
    status: 'ACTIVE',
    governingKnight: 'SIR_HEIMDALL',
  },
  {
    id: 'muse',
    name: 'muse',
    ip: '100.80.15.18',
    role: 'OpenMuse Autonomous Agent Computer & React Native Copilot Surface',
    status: 'ACTIVE',
    governingKnight: 'LUKAS_OMEGA',
  },
];

// O(1) lookup index for mesh nodes by canonical ID or alias.
const MESH_NODE_INDEX = new Map<string, TailscaleMeshNode>();
for (const meshNode of TAILSCALE_MESH_NODES) {
  MESH_NODE_INDEX.set(meshNode.id, meshNode);
  if (meshNode.aliases) {
    for (const alias of meshNode.aliases) {
      MESH_NODE_INDEX.set(alias, meshNode);
    }
  }
}

const nineRouterAdapter = createEnvironmentNineRouterAdapter();
const omniRouter = createDefaultOmniRouter({ nineRouterAdapter });

// ── Health check (graceful deploys / load balancers) ──
app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok', clients: wss.clients.size, helios: ENABLE_HELIOS });
});

app.get(['/api/bifrost/9router/health', '/v1/9router/health'], async (_req, res) => {
  const health = await nineRouterAdapter.health();
  const status = health.status === 'healthy' ? 200 : 503;
  res.status(status).json({
    endpoint: nineRouterAdapter.baseUrl,
    keyConfigured: Boolean(process.env.NINE_ROUTER_API_KEY),
    health,
  });
});

app.get(['/api/bifrost/worldtree/health'], (_req, res) => {
  const status = worldTreeCascade.getStatus();
  res.status(200).json({
    status: 'ok',
    worldTreeRootUuid: status.worldTreeRootUuid,
    tiers: {
      tier1_flash: status.tiers.tier1_flash.status,
      tier2_vector: status.tiers.tier2_vector.status,
      tier3_vfs: status.tiers.tier3_vfs.status,
      tier4_cloudbrain: status.tiers.tier4_cloudbrain.status,
    },
    manifestNotebooks: status.manifest.totalNotebooks,
    tokenReductionPct: status.metrics.tokenReductionPct,
  });
});

app.get('/v1/inference/registry', requireOperator, (_req, res) => {
  res.status(200).json(omniRouter.snapshot());
});

app.post('/v1/inference/execute', requireOperator, async (req, res) => {
  const body = (req.body ?? {}) as Partial<InferenceExecutionRequest> & {
    worldTreeContext?: {
      enabled?: boolean;
      knightId?: string;
      category?: string;
      topK?: number;
      maxTier?: 1 | 2 | 3 | 4;
    };
  };
  if (!body.compiledPrompt || typeof body.compiledPrompt !== 'string') {
    res.status(400).json({ error: 'INVALID_REQUEST', message: 'compiledPrompt is required' });
    return;
  }
  const realm = typeof body.tenantId === 'string' ? body.tenantId : 'sovereign-root';
  const estimatedTokens =
    Math.ceil(body.compiledPrompt.length / 4) + (body.modelRequirements?.maxOutputTokens ?? 512);
  const quota = tenantRegistry.consumeTokenQuota(realm, estimatedTokens);
  if (!quota.allowed) {
    res.status(429).json({ error: 'TENANT_QUOTA_EXCEEDED', realm, remaining: quota.remaining });
    return;
  }

  let compiledPrompt = body.compiledPrompt;
  let worldTreeMeta:
    | {
        queryId: string;
        resolvedTier: string;
        cacheHit: boolean;
        airGapped: boolean;
        hitsCount: number;
        matchedNotebookUuid?: string;
      }
    | undefined;

  const shouldHydrateWorldTree =
    Boolean(body.worldTreeContext?.enabled) ||
    Boolean(body.worldTreeContext?.knightId) ||
    Boolean(body.context?.packetRef?.startsWith('vfs://worldtree/'));

  if (shouldHydrateWorldTree) {
    const wtResult = await worldTreeCascade.query({
      query: body.compiledPrompt,
      knightId: body.worldTreeContext?.knightId,
      category: body.worldTreeContext?.category,
      tenantId: realm,
      dataClassification: body.intent?.dataClassification,
      maxTier: body.worldTreeContext?.maxTier ?? 3,
      topK: body.worldTreeContext?.topK ?? 3,
    });
    worldTreeMeta = {
      queryId: wtResult.queryId,
      resolvedTier: wtResult.resolvedTier,
      cacheHit: wtResult.cacheHit,
      airGapped: wtResult.airGapped,
      hitsCount: wtResult.hits.length,
      matchedNotebookUuid: wtResult.matchedNotebook?.canonical_uuid ?? wtResult.matchedNotebook?.id,
    };
    if (wtResult.hits.length > 0) {
      const contextBlock = wtResult.hits
        .map(
          (h, i) =>
            `[WT#${i + 1} ${h.tier} ${h.source}] ${h.title ? `${h.title}: ` : ''}${h.content}`,
        )
        .join('\n')
        .slice(0, 3000);
      compiledPrompt = `[WORLDTREE_CLOUDBRAIN_CONTEXT]\n${contextBlock}\n[/WORLDTREE_CLOUDBRAIN_CONTEXT]\n\n${body.compiledPrompt}`;
    }
  }

  const request: InferenceExecutionRequest = {
    schemaVersion: 'camelot.inference-request/1',
    requestId: body.requestId ?? createInferenceRequestId('bifrost'),
    tenantId: realm,
    intent: body.intent ?? { class: 'chat', riskTier: 'low', dataClassification: 'internal' },
    modelRequirements: body.modelRequirements ?? {},
    context: body.context ?? { packetRef: 'pkt://bifrost-http', promptHash: 'sha256:http' },
    execution: body.execution ?? { retryPolicy: 'one_alternate_endpoint' },
    compiledPrompt,
  };

  try {
    const report = await omniRouter.execute(request);
    res.status(200).json(worldTreeMeta ? { ...report, worldTree: worldTreeMeta } : report);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'inference execution failed';
    const status = message.startsWith('SENTINEL_BLOCKED') ? 403 : 503;
    res.status(status).json({ error: message });
  }
});

// ── Mesh Topology Endpoints ──
app.get(['/mesh', '/api/mesh', '/api/mesh/nodes'], requireMeshTelemetryAuth, (_req, res) => {
  res.status(200).json({
    status: 'ONLINE',
    account: 'Cyberdad247@github',
    nodeCount: TAILSCALE_MESH_NODES.length,
    nodes: TAILSCALE_MESH_NODES,
  });
});

app.get(
  ['/api/mesh/moto', '/api/moto', '/telemetry/moto'],
  requireMeshTelemetryAuth,
  (_req, res) => {
    const motoNode = TAILSCALE_MESH_NODES.find((n) => n.id === 'motorola-moto-g-power');
    res.status(200).json({
      node: motoNode,
      telemetry: {
        status: 'ONLINE_STANDBY',
        role: 'Auxiliary Mobile Sentinel & Backup Telemetry Relay',
        tailscaleIp: '100.89.129.105',
        primaryCockpit: '100.106.246.126',
        governingKnight: 'SIR_HEIMDALL',
        activePorts: { auxSentinelRelay: 8092, termuxSsh: 8023 },
      },
    });
  },
);

app.get(['/api/mesh/node/:id', '/api/mesh/nodes/:id'], requireMeshTelemetryAuth, (req, res) => {
  const queryId = String(req.params.id ?? '');
  const node = MESH_NODE_INDEX.get(queryId);
  if (!node) {
    res.status(404).json({ error: 'Node not found' });
    return;
  }
  res.status(200).json(node);
});

// ── Ecosystem & VPS Hub Self-Triage Endpoint ──
app.get(['/triage', '/api/triage'], requireMeshTelemetryAuth, async (req, res) => {
  try {
    const report = await runEcosystemTriage();
    const httpStatus = req.query.strict === '1' && report.status === 'CRITICAL' ? 503 : 200;
    res.status(httpStatus).json(report);
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : 'ecosystem triage failed',
    });
  }
});

// ── Broadcast helper: push unified state to every open client ──
function requireMeshTelemetryAuth(
  req: Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  const provided = req.header('x-camelot-token')?.replace(/^Bearer\s+/i, '') ?? '';
  if (!MESH_TELEMETRY_TOKEN) {
    res.status(503).json({ error: 'mesh telemetry authentication is not configured' });
    return;
  }
  const expectedBuffer = Buffer.from(MESH_TELEMETRY_TOKEN);
  const providedBuffer = Buffer.from(provided);
  if (
    expectedBuffer.length !== providedBuffer.length ||
    !timingSafeEqual(expectedBuffer, providedBuffer)
  ) {
    res.status(401).json({ error: 'mesh telemetry authentication failed' });
    return;
  }
  next();
}

function broadcastTopic(topic: string, msg: string): void {
  for (const client of wss.clients) {
    const ws = client as LiveSocket;
    if (ws.readyState !== WebSocket.OPEN) continue;
    if (ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) continue;
    if (ws.topics && !ws.topics.has(topic) && !ws.topics.has('*')) continue;
    ws.send(msg);
  }
}

function broadcastState(): void {
  const msg = JSON.stringify({ type: 'STATE_UPDATE', payload: snapshot() });
  broadcastTopic('state', msg);
}

// Persist a command's side effects via SovereignDB (best-effort; broadcast
// already reflects state, so DB failures never block the live update).
async function persistCommand(cmd: Command): Promise<void> {
  try {
    if (cmd.action === 'add_transaction') {
      await SovereignDB.postTransaction(
        'command',
        'add_transaction',
        cmd.amount,
        'default-account',
      );
    } else if (cmd.action === 'remind') {
      await SovereignDB.logMessage(
        'default-thread',
        'SYSTEM',
        `Reminder set for ${cmd.who}`,
        'LOGGED',
      );
    } else if (cmd.action === 'order') {
      await SovereignDB.logMessage(
        'default-thread',
        'SYSTEM',
        `Order placed: ${cmd.item}`,
        'LOGGED',
      );
    } else {
      await SovereignDB.logMessage(
        'default-thread',
        'SYSTEM',
        `Unrecognized command: ${cmd.raw ?? cmd.action}`,
        'LOGGED',
      );
    }
  } catch (error) {
    console.error('persistCommand failed:', error);
  }
}

// ── Helios voice path (Task D) — lazy-loaded so the gateway boots without the
// AI deps/keys. Routes a voice command through Lakisha, applies any returned
// swarm tasks to the Microcubic Matrix, and reflects swarm progress in state. ──
let swarmListenerAttached = false;

async function getSwarm() {
  const mod = await import('./swarm/MicrocubicSwarm');
  if (!swarmListenerAttached) {
    mod.swarmMatrix.on('cube_collapsed', () => {
      state.swarm.completed++;
      if (state.swarm.completed >= state.swarm.tasks) {
        state.swarm.active = false;
      }
      publishHermes(SWARM_EVENTS, {
        event: 'cube_collapsed',
        completed: state.swarm.completed,
        total: state.swarm.tasks,
      });
      broadcastState();
    });
    swarmListenerAttached = true;
  }
  return mod.swarmMatrix;
}

async function runHeliosCommand(textCommand: string, ws: WebSocket): Promise<void> {
  const { HeliosHarness } = await import('./ai/HeliosHarness');

  ws.send(
    JSON.stringify({
      type: 'VOICE_FEEDBACK',
      payload: { text: 'Ingesting command into Helios Core...' },
    }),
  );

  const lakishaResponse = await HeliosHarness.askLakisha(textCommand, state);

  if (Array.isArray(lakishaResponse.mutations)) {
    for (const mutation of lakishaResponse.mutations) {
      console.log('[State Mutation]:', mutation);
      // Apply persistence here as mutation handlers come online.
    }
  }

  const swarmTasks = lakishaResponse.swarm_tasks ?? [];
  if (swarmTasks.length > 0) {
    const swarmMatrix = await getSwarm();
    const tasksToSpawn = swarmTasks.map(
      (task: { type: string; payload: unknown }, index: number) => ({
        id: `cube-${Date.now()}-${index}`,
        type: task.type,
        payload: task.payload,
      }),
    );

    state.swarm.active = true;
    state.swarm.tasks = tasksToSpawn.length;
    state.swarm.completed = 0;

    swarmMatrix.unleash(tasksToSpawn);
    publishHermes(SWARM_EVENTS, { event: 'swarm_unleashed', tasks: tasksToSpawn.length });
    ws.send(
      JSON.stringify({
        type: 'VOICE_FEEDBACK',
        payload: {
          text: `${lakishaResponse.feedback} Spawning ${tasksToSpawn.length} Microcubes.`,
        },
      }),
    );
  } else {
    ws.send(
      JSON.stringify({ type: 'VOICE_FEEDBACK', payload: { text: lakishaResponse.feedback } }),
    );
  }

  state.lastCommand = 'voice_command';
  state.updatedAt = new Date().toISOString();
  broadcastState();
}

// vMAX //ROUTE + //REZERO — remote MCP endpoint must be a Tailscale URL.
const REMOTE_MCP_URL = process.env.REMOTE_MCP_URL;
const ROUTE_BUDGET_MS = Number(process.env.ROUTE_BUDGET_MS) || 900;

// Route an utterance: classify lane (local-first / Tailscale remote-MCP bypass
// with REZERO), apply in-memory state, persist local side effects, broadcast.
async function handleUtterance(raw: string): Promise<RouteOutcome> {
  const outcome = await route(raw, { remoteMcpUrl: REMOTE_MCP_URL, budgetMs: ROUTE_BUDGET_MS });
  applyCommand(outcome.command);

  // Only known local actions get DB persistence via a microcube.
  if (outcome.lane === 'LOCAL_TOOLS' && outcome.command.action !== 'unknown') {
    try {
      await matrix.executeCube({ id: randomUUID(), command: outcome.command });
      await persistCommand(outcome.command);
    } catch (error) {
      console.error('microcube execution failed:', error);
    }
  }

  setRouteTelemetry({
    response: outcome.response,
    lane: outcome.lane,
    latencyMs: outcome.latencyMs,
    rezeroed: outcome.rezeroed,
  });
  console.log(
    `route ${outcome.lane}${outcome.rezeroed ? ` (//REZERO: ${outcome.reason})` : ''} ` +
      `${outcome.latencyMs}ms -> ${outcome.command.action}`,
  );
  broadcastState();
  return outcome;
}

// ── Task 2.4 — SMS/webhook ingress (Telnyx/Bandwidth), HMAC-signed + rate-limited ──
const webhookLimiter = rateLimit({ windowMs: 60_000, max: 60, standardHeaders: true });

// ── KBA Cartridge: HMAC issuance + HITL dispatch ──
const issueLimiter = rateLimit({
  windowMs: 60_000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

const hitlLimiter = rateLimit({
  windowMs: 60_000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
});

const IssueBodySchema = z.object({
  actionId: z
    .string()
    .min(8, 'actionId too short')
    .max(64, 'actionId too long')
    .regex(
      /^KBA_(SYNC|AUDIT|REROUTE|REZERO|HEAL|NANO|SCAN|FORGE)_[A-Z0-9]{2,16}$/,
      'actionId must match KBA_<DOMAIN>_<UPPER_ALNUM>',
    ),
});

app.post('/api/bifrost/ws-ticket', requireOperator, issueLimiter, (req, res) => {
  const origin = req.body?.origin;
  const ticket = typeof origin === 'string' ? access.issueTicket(origin) : null;
  if (!ticket) return res.status(403).json({ error: 'TICKET_UNAVAILABLE' });
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ ticket, expiresInMs: 30_000 });
});

app.post('/api/bifrost/issue', requireOperator, issueLimiter, async (req, res) => {
  const parsed = IssueBodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'INVALID_BODY', issues: parsed.error.issues });
  }
  const { actionId } = parsed.data;
  try {
    const signed = issueSignedAction(actionId, WEBHOOK_SECRET);
    res.status(200).json(signed);
  } catch (err) {
    console.error('[Bifrost/issue] issuance failed:', err);
    res.status(500).json({ error: 'ISSUANCE_FAILED' });
  }
});

app.post('/api/bifrost/hitl', requireOperator, hitlLimiter, async (req, res) => {
  const actionId = req.header('x-webhook-action');
  const signature = req.header('x-webhook-signature');
  const expiresAtRaw = req.header('x-webhook-expires-at');
  const timestampRaw = req.header('x-webhook-timestamp');

  if (!actionId || !signature || !expiresAtRaw || !timestampRaw) {
    return res.status(400).json({ error: 'MISSING_HEADER' });
  }
  const timestamp = Number(timestampRaw);
  const expiresAt = Number(expiresAtRaw);
  if (!Number.isFinite(timestamp) || !Number.isFinite(expiresAt)) {
    return res.status(400).json({ error: 'MALFORMED_HEADER' });
  }

  try {
    verifyActionSignature({ actionId, timestamp, signature, expiresAt, secret: WEBHOOK_SECRET });
  } catch (err) {
    if (err instanceof SignatureError) {
      return res.status(401).json({ error: err.code, message: err.message });
    }
    return res.status(401).json({ error: 'UNKNOWN_SIG_ERROR' });
  }

  // Wire HITL to the Bifrost router. The verified signature authorizes the
  // action; we treat `kba ${actionId}` as a parseable utterance and feed it
  // through the existing `route()` so KBA actions flow through the same
  // //ROUTE + //REZERO governance as /webhook/sms. The router.ts NLP classifier
  // will land known KBA verbs on LOCAL_TOOLS and unknown verbs on REMOTE_MCP
  // bypass (Tailscale-guarded by the caller setup at process boot).
  const utterance = `kba ${actionId}`;
  const outcome = await route(utterance, {
    remoteMcpUrl: REMOTE_MCP_URL,
    budgetMs: ROUTE_BUDGET_MS,
  });
  applyCommand(outcome.command);
  setRouteTelemetry({
    response: outcome.response,
    lane: outcome.lane,
    latencyMs: outcome.latencyMs,
    rezeroed: outcome.rezeroed,
  });
  broadcastState();
  console.log(
    `[Bifrost/hitl] routed action=${actionId} lane=${outcome.lane} ` +
      `latency=${outcome.latencyMs}ms rezeroed=${outcome.rezeroed}`,
  );
  res.status(200).json({
    status: outcome.command.action === 'unknown' ? 'NO_LOCAL_HANDLER' : 'LOCKED_AND_ROUTED',
    actionId,
    timestamp,
    lane: outcome.lane,
    rezeroed: outcome.rezeroed,
  });
});

app.post('/webhook/sms', webhookLimiter, async (req: RawBodyRequest, res) => {
  const signature = req.header('x-webhook-signature');
  if (!verifyWebhookSignature(req.rawBody ?? '', signature, WEBHOOK_SECRET)) {
    return res.status(401).send('Invalid signature');
  }

  const { message } = req.body ?? {};
  if (typeof message !== 'string' || message.length === 0) {
    return res.status(400).send('Message is required');
  }

  await SovereignDB.logMessage(
    'default-thread',
    'SMS',
    `SMS webhook: ${message}`,
    'RECEIVED',
  ).catch((error) => console.error('webhook persist failed:', error));

  const outcome = await handleUtterance(message);
  res.status(200).json({
    status: 'received',
    lane: outcome.lane,
    command: outcome.command.action,
    rezeroed: outcome.rezeroed,
  });
});

// ── WebSocket: command intake + heartbeat + HiveIDE/VFS topic pub/sub ──
wss.on('connection', (ws: LiveSocket) => {
  ws.isAlive = true;
  ws.topics = new Set(['state']);
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  // Send the current unified state immediately on connect.
  ws.send(JSON.stringify({ type: 'STATE_UPDATE', payload: snapshot() }));

  ws.on('message', async (data) => {
    const raw = data.toString();
    let frameType: string | undefined;
    let parsedFrame: Record<string, unknown> | undefined;
    let payloadText = raw;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        parsedFrame = parsed as Record<string, unknown>;
        frameType = typeof parsedFrame.type === 'string' ? parsedFrame.type : undefined;
        if (typeof parsedFrame.payload === 'string') {
          payloadText = parsedFrame.payload;
        }
      }
    } catch {
      // Plain-text command frame — treat the whole payload as the command.
    }

    // ── Signed multi-tenant envelope verification gate ────────────────────
    if (frameType === 'SIGNED_ENVELOPE' && parsedFrame?.envelope) {
      const env = parsedFrame.envelope as { header?: { realm?: string } };
      const realm = typeof env?.header?.realm === 'string' ? env.header.realm : '';
      const check = tenantRegistry.verifyTenantEnvelope(realm, env as never);
      ws.send(
        JSON.stringify({
          type: check.valid ? 'ENVELOPE_ACCEPTED' : 'ENVELOPE_REJECTED',
          payload: {
            realm,
            valid: check.valid,
            reasons: check.reasons,
            trust_band: check.trust_band,
          },
        }),
      );
      return;
    }

    // ── HiveIDE / Spatial VFS topic subscription control frames ────────────
    if (frameType === 'SUBSCRIBE' || frameType === 'UNSUBSCRIBE') {
      const rawTopics = Array.isArray(parsedFrame?.topics) ? parsedFrame.topics : [];
      const rawRealm =
        typeof parsedFrame?.realm === 'string' ? normalizeRealm(parsedFrame.realm) : null;
      const topics = ws.topics ?? new Set(['state']);
      for (const candidate of rawTopics) {
        if (typeof candidate !== 'string') continue;
        const clean = candidate.trim();
        if (!clean || clean.length > 128) continue;
        const scoped = rawRealm ? namespaceTopic(rawRealm, clean) : clean;
        if (frameType === 'SUBSCRIBE' && topics.size < MAX_TOPICS_PER_CLIENT) {
          topics.add(scoped);
        } else if (frameType === 'UNSUBSCRIBE') {
          topics.delete(scoped);
        }
      }
      ws.topics = topics;
      ws.send(
        JSON.stringify({
          type: 'SUBSCRIBED',
          payload: { realm: rawRealm, topics: Array.from(topics) },
        }),
      );
      return;
    }

    // ── Omni-Voice D.A.G. ingress routing ─────────────────────────────────
    // Runs before any LLM work: the ᛟ_ runic bypass and the Softmax persona
    // dispatch are both deterministic, so a control token never pays inference
    // cost. This mirrors control_plane/dispatch/omni_voice_dag.py, and the port
    // is pinned to that module by the vectors in omniVoice.crystal.json.
    const omni = routeOmniVoice(payloadText);
    setOmniVoiceTelemetry({
      status: omni.status,
      path: omni.path,
      knight: omni.knight ?? null,
      tau: omni.tau ?? null,
      confidence: omni.confidence ?? null,
      delegatesRune: omni.delegatesRune ?? null,
    });
    console.log(
      `omni-voice ${omni.status} path=${omni.path} knight=${omni.knight ?? '-'}${omni.tau != null ? ` tau=${omni.tau}` : ''}${omni.delegatesRune ? ` rune=${omni.delegatesRune}` : ''}`,
    );

    if (omni.status === 'ROUTED_BYPASS') {
      // A rune is a control token, not an utterance: it never reaches the NLP
      // parser or the remote MCP lane. Executing the delegated rune is the
      // Python router's job (HITL-gated), so the gateway reports the dispatch
      // rather than pretending it already ran.
      ws.send(
        JSON.stringify({
          type: 'VOICE_FEEDBACK',
          payload: {
            text: `Rune ${omni.token} dispatched to ${omni.knight} via ${omni.delegatesRune}.`,
          },
        }),
      );
      broadcastState();
      return;
    }

    // Voice commands route through Helios when enabled; everything else uses the
    // deterministic NLP parser so the gateway works without AI keys.
    if (ENABLE_HELIOS && frameType === 'VOICE_COMMAND') {
      try {
        await runHeliosCommand(payloadText, ws);
      } catch (error) {
        console.error('[Helios] command failed:', error);
        ws.send(
          JSON.stringify({ type: 'VOICE_FEEDBACK', payload: { text: 'Helios command failed.' } }),
        );
      }
      return;
    }

    await handleUtterance(payloadText);
  });

  ws.on('error', (error) => {
    console.error('WebSocket error:', error);
  });
});

// ── Task 2.2 — reaper: drop sockets that miss heartbeats ──
const interval = setInterval(() => {
  for (const client of wss.clients) {
    const ws = client as LiveSocket;
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 30_000);

wss.on('close', () => clearInterval(interval));

// Fail fast on unbound datastore: SovereignDB/Prisma need DATABASE_URL
// (Postgres via @sovereign/db in prod, sqlite file:./vault.db locally —
// see apps/bifrost/.env.example). Booting deaf to the ledger is worse than
// refusing to boot.
const DATABASE_URL = process.env.DATABASE_URL ?? '';
if (!DATABASE_URL) {
  throw new Error('DATABASE_URL is not set — refusing to boot with an unbound datastore.');
}

server.listen(PORT, () => {
  console.log(`Bifrost gateway listening on port ${PORT} (helios=${ENABLE_HELIOS})`);
});

// ── Graceful shutdown: drain sockets, close server, disconnect Prisma ──
async function shutdown(signal: string): Promise<void> {
  console.log(`${signal} received — shutting down...`);
  clearInterval(interval);
  for (const client of wss.clients) client.terminate();
  wss.close();
  server.close();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

export {
  app,
  broadcastTopic,
  omniRouter,
  server,
  tenantRegistry,
  whiteLabelGenerator,
  worldTreeCascade,
  worldTreeMemoryCiCd,
  worldTreeOptimizer,
  wss,
};
