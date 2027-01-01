#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Cybertronia interface node probe CLI (Node ESM, stdlib only).
// Probes required local services, optional local services, VPS Hub endpoints,
// and configured laptop/edge peer descriptors. Prints one JSON object and
// exits 0 when required local services are live, else 2. Never reads .env.

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CHECK_TIMEOUT_MS = 2000;
const VPS_HOST = '100.110.180.18';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OPEN_NOTEBOOK_DIR = path.join(ROOT, '03_VAULT', 'runtime_state', 'open_notebook');
const MEMCASTLE_DB = path.join(ROOT, '03_VAULT', 'memory', 'memcastle.db');
const LOCAL_QDRANT = ['127.0.0.1', 6333];
const HUB_QDRANT = [VPS_HOST, 6333];

const REQUIRED_LOCAL = [
  ['bifrost_sidecar', '127.0.0.1', 8011],
  ['go_router', '127.0.0.1', 8077],
];

const OPTIONAL_LOCAL = [
  ['cognitive_service', '127.0.0.1', 8092],
  ['opencodex', '127.0.0.1', 10100],
  ['omnivoice', '127.0.0.1', 3002],
];

function portOpen(host, port, timeoutMs = CHECK_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const finish = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

function parsePeerUrl(raw) {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url;
  } catch {
    return null;
  }
}

async function probeRemotePeer(kind, label, rawUrl) {
  const url = parsePeerUrl(rawUrl);
  if (!url) {
    return {
      kind,
      label,
      baseUrl: null,
      health: 'UNKNOWN',
      latencyMs: null,
      checkedAt: null,
      detail: 'not configured',
    };
  }
  const host = url.hostname;
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
  const started = Date.now();
  const ok = await portOpen(host, port);
  return {
    kind,
    label,
    baseUrl: url.origin,
    health: ok ? 'LIVE' : 'DARK',
    latencyMs: Date.now() - started,
    checkedAt: new Date().toISOString(),
    detail: ok ? 'tcp connect ok' : 'tcp connect failed',
  };
}

function localHostAddresses() {
  const hosts = ['127.0.0.1'];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const iface of list ?? []) {
      if (iface.family === 'IPv4' && !iface.internal && !hosts.includes(iface.address)) {
        hosts.push(iface.address);
      }
    }
  }
  return hosts;
}

async function probeService(name, port, host) {
  const started = Date.now();
  const hosts = host ? [host] : localHostAddresses();
  const results = await Promise.all(hosts.map((candidate) => portOpen(candidate, port)));
  const liveIndex = results.findIndex(Boolean);
  return {
    name,
    port,
    host: liveIndex >= 0 ? hosts[liveIndex] : hosts[0],
    health: liveIndex >= 0 ? 'LIVE' : 'DARK',
    latencyMs: Date.now() - started,
  };
}

function fileReadable(filePath) {
  try {
    fs.accessSync(filePath, fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function dirReadable(dirPath) {
  try {
    fs.accessSync(dirPath, fs.constants.R_OK);
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

async function main() {
  const requiredLocal = await Promise.all(
    REQUIRED_LOCAL.map(([name, _host, port]) => probeService(name, port)),
  );
  const optionalLocal = await Promise.all(
    OPTIONAL_LOCAL.map(([name, host, port]) => probeService(name, port, host)),
  );

  const [vpsBifrost, vpsHermes, localQdrant, hubQdrant] = await Promise.all([
    probeService('sir_heimdall_bifrost', 3001, VPS_HOST),
    probeService('sir_hermes_cognitive', 8095, VPS_HOST),
    probeService('qdrant_local', LOCAL_QDRANT[1], LOCAL_QDRANT[0]),
    probeService('qdrant_hub', HUB_QDRANT[1], HUB_QDRANT[0]),
  ]);

  const vpsLiveCount = [vpsBifrost, vpsHermes].filter((s) => s.health === 'LIVE').length;
  const vpsHealth = vpsLiveCount === 2 ? 'LIVE' : vpsLiveCount === 1 ? 'DEGRADED' : 'DARK';

  const [laptopServer, edgeCommandCenter] = await Promise.all([
    probeRemotePeer(
      'laptop-server',
      'Laptop Server',
      process.env.CAMELOT_LAPTOP_URL,
    ),
    probeRemotePeer(
      'edge-command-center',
      'Edge Command Center',
      process.env.CAMELOT_EDGE_URL,
    ),
  ]);

  // CloudBrain tier protocols (docs/architecture/cloudbrain_bifrost_architecture.md):
  // L1 = Go Bifrost sidecar flash cache :8011.
  // L2 = vector memory: Qdrant :6333 (local or VPS Hub) or MemCastle SQLite-vec.
  // L3 = Open-Notebook local living tissue directory.
  // L4 = NotebookLM WorldTree through the VPS Hub (read-only; never invented).
  const l2Live = localQdrant.health === 'LIVE' || hubQdrant.health === 'LIVE' || fileReadable(MEMCASTLE_DB);
  const l4 = vpsHealth;
  const requiredLive = requiredLocal.every((s) => s.health === 'LIVE');
  const output = {
    schemaVersion: 'interface-node/1',
    nodeId: 'cybertronia',
    checkedAt: new Date().toISOString(),
    secretsSerialized: false,
    health: requiredLive ? 'LIVE' : 'DARK',
    localRequired: requiredLocal,
    localOptional: optionalLocal,
    vpsHub: {
      kind: 'vps-hub',
      label: 'VPS Hub',
      baseUrl: `http://${VPS_HOST}`,
      health: vpsHealth,
      checkedAt: new Date().toISOString(),
      services: [vpsBifrost, vpsHermes],
    },
    peers: [laptopServer, edgeCommandCenter],
    cloudbrain: {
      l1: requiredLocal.find((s) => s.name === 'bifrost_sidecar')?.health ?? 'UNKNOWN',
      l2: l2Live ? 'LIVE' : 'DARK',
      l3: dirReadable(OPEN_NOTEBOOK_DIR) ? 'LIVE' : 'DARK',
      l4,
    },
  };

  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  process.exitCode = requiredLive ? 0 : 2;
}

main().catch((err) => {
  process.stdout.write(
    `${JSON.stringify(
      {
        schemaVersion: 'interface-node/1',
        nodeId: 'cybertronia',
        checkedAt: new Date().toISOString(),
        secretsSerialized: false,
        health: 'UNKNOWN',
        error: err instanceof Error ? err.message : String(err),
      },
      null,
      2,
    )}\n`,
  );
  process.exitCode = 2;
});
