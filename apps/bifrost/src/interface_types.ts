// SPDX-License-Identifier: MIT
// Shared Bifrost-side types for the Cybertronia interface node gateway.
// Mirrors the shell contract (apps/vmax-shell/src/lib/interfaceContract.ts).

export const INTERFACE_SCHEMA_VERSION = 'interface-node/1' as const;

export type InterfacePeerKind = 'cybertronia' | 'laptop-server' | 'edge-command-center' | 'vps-hub';
export type InterfaceHealth = 'LIVE' | 'DEGRADED' | 'DARK' | 'UNKNOWN';
export type InterfaceRiskClass = 'read_only' | 'low' | 'high' | 'destructive';
export type InterfaceCommandTarget = Exclude<InterfacePeerKind, 'vps-hub'>;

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
  secretsSerialized: false;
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

export interface InterfaceCloudBrainSyncRequest {
  requested: true;
  requestedAt: string;
  reason: string;
}

export interface CloudBrainPort {
  getStatus(): Promise<InterfaceCloudBrainStatus>;
  requestSync(reason: string): Promise<InterfaceCloudBrainSyncRequest>;
}

export const INTERFACE_OPTIONAL_LOCAL = ['cognitive_service', 'opencodex', 'omnivoice'] as const;

export interface InterfaceBrowserStatus {
  service: 'blood-browser';
  health: InterfaceHealth;
  checkedAt: string;
  detail?: string;
  secretsSerialized: false;
}
