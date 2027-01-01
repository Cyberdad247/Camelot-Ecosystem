// SPDX-License-Identifier: MIT
// Cybertronia Interface Node contract v1 (T00).
// Freeze route names and shared wire types here so shell, gateway, and probes
// do not drift. No network calls, no secrets, no runtime side effects.

export type InterfacePeerKind = 'cybertronia' | 'laptop-server' | 'edge-command-center' | 'vps-hub';
export type InterfaceHealth = 'LIVE' | 'DEGRADED' | 'DARK' | 'UNKNOWN';
export type InterfaceRiskClass = 'read_only' | 'low' | 'high' | 'destructive';
export type InterfaceCommandTarget = Exclude<InterfacePeerKind, 'vps-hub'>;
export type InterfaceRamProfile = 'node' | 'server';

export const INTERFACE_SCHEMA_VERSION = 'interface-node/1' as const;

export const INTERFACE_ENDPOINTS = {
  health: '/health',
  vpsmaxState: '/v1/vpsmax/state',
  multivoicePersonas: '/v1/multivoice/personas',
  multivoiceRoute: '/v1/multivoice/route',
  status: '/v1/interface/status',
  peers: '/v1/interface/peers',
  commands: '/v1/interface/commands',
  cloudbrainStatus: '/v1/interface/cloudbrain/status',
  cloudbrainSync: '/v1/interface/cloudbrain/sync',
  htmxStatus: '/htmx/interface/status',
  htmxPeers: '/htmx/interface/peers',
  browserStatus: '/v1/interface/browser/status',
  browserCapture: '/v1/interface/browser/capture',
  browserScreenshot: '/v1/interface/browser/screenshot',
  bloodCatalog: '/v1/interface/blood/catalog',
} as const;

export interface InterfaceBloodCatalogPick {
  name: string;
  url: string;
  author: string | null;
  description: string;
  loc: number | null;
  category: string;
}

export interface InterfaceBloodCatalog {
  schemaVersion: 'blood-awesome/1';
  generatedAt: string;
  source: { repo: string; license: string; files: string[] };
  totals: { parsedEntries: number; categories: number; picks: number };
  categoryCounts: Record<string, number>;
  picks: InterfaceBloodCatalogPick[];
  note: string;
  secretsSerialized: false;
}

export type InterfaceBrowserMode =
  | 'markdown'
  | 'text'
  | 'html'
  | 'links'
  | 'metadata'
  | 'extract'
  | 'screenshot';

export interface InterfaceBrowserStatus {
  service: 'blood-browser';
  health: InterfaceHealth;
  checkedAt: string;
  detail?: string;
  secretsSerialized: false;
}

export interface InterfaceServiceStatus {
  name: string;
  port?: number;
  health: InterfaceHealth;
  reason?: string;
}

export interface InterfaceRamStatus {
  usedMb: number | null;
  totalMb: number | null;
  ceilingMb: 4096 | 8192;
  health: InterfaceHealth;
}

export interface InterfaceCloudBrainStatus {
  l1: InterfaceHealth;
  l2: InterfaceHealth;
  l3: InterfaceHealth;
  l4: InterfaceHealth;
  authorityEpoch?: number;
  syncSequence?: number;
  generatedAt?: string;
}

export interface InterfaceNodeStatus {
  schemaVersion: typeof INTERFACE_SCHEMA_VERSION;
  nodeId: InterfacePeerKind;
  generatedAt: string;
  health: InterfaceHealth;
  services: InterfaceServiceStatus[];
  ram: InterfaceRamStatus;
  cloudbrain: InterfaceCloudBrainStatus;
  secretsSerialized: false;
}

export interface InterfacePeer {
  kind: InterfacePeerKind;
  label: string;
  baseUrl: string | null;
  health: InterfaceHealth;
  latencyMs: number | null;
  checkedAt: string | null;
  detail?: string;
}

export interface InterfaceCommandRequest {
  target: InterfaceCommandTarget;
  action: string;
  riskClass: InterfaceRiskClass;
  approvalToken?: string;
  payload?: Record<string, unknown>;
}

export type InterfaceCommandDecisionValue = 'ALLOW' | 'DENY' | 'HITL';

export interface InterfaceCommandDecision {
  decision: InterfaceCommandDecisionValue;
  reason: string;
  code: 'ALLOWED' | 'HITL_REQUIRED' | 'DENIED_SECRET' | 'DENIED_POLICY' | 'DENIED_UNKNOWN_ACTION';
}

export interface InterfaceCommandAccepted {
  accepted: true;
  target: InterfaceCommandTarget;
  action: string;
  messageId: string;
  queuedAt: string;
  secretsSerialized: false;
}

export interface InterfaceOutboxEvent {
  id: string;
  createdAt: string;
  target: InterfaceCommandTarget;
  action: string;
  riskClass: InterfaceRiskClass;
  attempts: number;
  state: 'queued' | 'drained';
  lastError?: string;
}

export const INTERFACE_RAM_LIMITS = {
  nodeCeilingMb: 4096,
  nodeDegradedAboveMb: 3500,
  serverCeilingMb: 8192,
} as const;

export const INTERFACE_OPTIONAL_TRIM_ORDER = [
  'omnivoice',
  'opencodex',
  'cognitive_service',
] as const;
