// SPDX-License-Identifier: MIT
// CloudBrain 4-tier read-only bridge for the Cybertronia interface node (T60).

import fs from 'node:fs';
import path from 'node:path';
import type {
  CloudBrainPort,
  InterfaceCloudBrainStatus,
  InterfaceCloudBrainSyncRequest,
  InterfaceHealth,
} from './interface_types';
import type { TierHealthStatus, WorldTreeCascadeStatus } from './worldtree/contracts';

export interface InterfaceCloudBrainOptions {
  repoRoot?: string;
  openNotebookDir?: string;
  getCascadeStatus?: () => WorldTreeCascadeStatus;
  getHubMeta?: () => { authorityEpoch: number; syncSequence: number } | null;
  now?: () => string;
}

function mapTierHealth(status: TierHealthStatus): InterfaceHealth {
  switch (status) {
    case 'online':
      return 'LIVE';
    case 'degraded':
      return 'DEGRADED';
    case 'offline':
      return 'DARK';
    default:
      return 'UNKNOWN';
  }
}

function dirReadable(dir: string): boolean {
  try {
    fs.accessSync(dir, fs.constants.R_OK);
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

export function resolveOpenNotebookDir(repoRoot?: string): string {
  if (process.env.CAMELOT_OPEN_NOTEBOOK_DIR) return process.env.CAMELOT_OPEN_NOTEBOOK_DIR;
  const root = repoRoot ?? process.env.CAMELOT_REPO_ROOT ?? path.resolve(__dirname, '../../..');
  return path.join(root, '03_VAULT', 'runtime_state', 'open_notebook');
}

export function createInterfaceCloudBrain(
  options: InterfaceCloudBrainOptions = {},
): CloudBrainPort {
  const now = options.now ?? (() => new Date().toISOString());
  const openNotebookDir = options.openNotebookDir ?? resolveOpenNotebookDir(options.repoRoot);

  return {
    async getStatus(): Promise<InterfaceCloudBrainStatus> {
      let l1: InterfaceHealth = 'UNKNOWN';
      let l2: InterfaceHealth = 'UNKNOWN';
      let l3: InterfaceHealth = 'UNKNOWN';
      let l4: InterfaceHealth = 'UNKNOWN';

      if (options.getCascadeStatus) {
        try {
          const status = options.getCascadeStatus();
          l1 = mapTierHealth(status.tiers.tier1_flash.status);
          l2 = mapTierHealth(status.tiers.tier2_vector.status);
          l3 = mapTierHealth(status.tiers.tier3_vfs.status);
          l4 = mapTierHealth(status.tiers.tier4_cloudbrain.status);
        } catch {
          l1 = 'UNKNOWN';
          l2 = 'UNKNOWN';
          l3 = 'DARK';
          l4 = 'UNKNOWN';
        }
      } else {
        l3 = dirReadable(openNotebookDir) ? 'LIVE' : 'DARK';
      }

      const hubMeta = options.getHubMeta?.() ?? null;
      return {
        l1,
        l2,
        l3,
        l4,
        ...(hubMeta
          ? { authorityEpoch: hubMeta.authorityEpoch, syncSequence: hubMeta.syncSequence }
          : {}),
        generatedAt: now(),
        secretsSerialized: false,
      };
    },

    async requestSync(reason: string): Promise<InterfaceCloudBrainSyncRequest> {
      const cleanReason = reason.trim().slice(0, 200) || 'operator-request';
      return {
        requested: true,
        requestedAt: now(),
        reason: cleanReason,
      };
    },
  };
}
