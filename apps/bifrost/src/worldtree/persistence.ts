// SPDX-License-Identifier: MIT
// Durable Prisma Persistence Adapters for Anya L7 HITL Proposals,
// Open-Notebook Memory CI/CD Runs, and White-Label Enterprise Realms.

import { PrismaClient } from '../generated/client';
import type { WhiteLabelEnterpriseBundle } from '../whitelabel/generator';
import type { OptimizationProposal } from './contracts';
import type { MemoryCiCdRunReceipt } from './memory-cicd';

export interface WorldTreePersistenceAdapter {
  loadProposals(): Promise<OptimizationProposal[]>;
  upsertProposal(proposal: OptimizationProposal): Promise<void>;
  loadCiCdRuns(limit?: number): Promise<MemoryCiCdRunReceipt[]>;
  saveCiCdRun(receipt: MemoryCiCdRunReceipt): Promise<void>;
}

export interface WhiteLabelPersistenceAdapter {
  loadAll(): Promise<WhiteLabelEnterpriseBundle[]>;
  upsert(bundle: WhiteLabelEnterpriseBundle): Promise<void>;
}

export function createPrismaWorldTreeAdapter(
  prismaClient?: PrismaClient,
): WorldTreePersistenceAdapter {
  const prisma = prismaClient ?? new PrismaClient({ log: ['error'] });
  return {
    async loadProposals() {
      const rows = await prisma.worldTreeProposal.findMany({
        orderBy: { createdAt: 'asc' },
        take: 128,
      });
      return rows.map((row) => {
        let payload: Record<string, unknown> = {};
        try {
          payload = JSON.parse(row.payloadJson) as Record<string, unknown>;
        } catch {
          payload = {};
        }
        return {
          proposalId: row.proposalId,
          kind: row.kind as OptimizationProposal['kind'],
          status: row.status as OptimizationProposal['status'],
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
          governor: 'ANYA_OMEGA',
          councilSigners: ['ANYA_OMEGA', 'MERLIN_OMEGA', 'LADY_MNEMOSYNE', 'SIR_HELIOS'],
          targetNotebookUuid: row.targetNotebookUuid,
          targetTitle: row.targetTitle,
          knightId: row.knightId ?? undefined,
          summary: row.summary,
          impactCount: row.impactCount,
          payload,
          decisionNote: row.decisionNote ?? undefined,
          executionError: row.executionError ?? undefined,
        };
      });
    },
    async upsertProposal(proposal) {
      await prisma.worldTreeProposal.upsert({
        where: { proposalId: proposal.proposalId },
        create: {
          proposalId: proposal.proposalId,
          kind: proposal.kind,
          status: proposal.status,
          targetNotebookUuid: proposal.targetNotebookUuid,
          targetTitle: proposal.targetTitle,
          knightId: proposal.knightId ?? null,
          summary: proposal.summary,
          impactCount: proposal.impactCount,
          payloadJson: JSON.stringify(proposal.payload),
          decisionNote: proposal.decisionNote ?? null,
          executionError: proposal.executionError ?? null,
        },
        update: {
          status: proposal.status,
          decisionNote: proposal.decisionNote ?? null,
          executionError: proposal.executionError ?? null,
        },
      });
    },
    async loadCiCdRuns(limit = 64) {
      const rows = await prisma.memoryCiCdRun.findMany({
        orderBy: { createdAt: 'desc' },
        take: Math.min(Math.max(limit, 1), 64),
      });
      const parsed: MemoryCiCdRunReceipt[] = [];
      for (const row of rows) {
        try {
          parsed.push(JSON.parse(row.receiptJson) as MemoryCiCdRunReceipt);
        } catch {
          // Skip corrupt row
        }
      }
      return parsed;
    },
    async saveCiCdRun(receipt) {
      await prisma.memoryCiCdRun.upsert({
        where: { runId: receipt.runId },
        create: {
          runId: receipt.runId,
          trigger: receipt.trigger,
          status: receipt.status,
          alexandriaRootSeal: receipt.alexandriaRootSeal,
          compressionRatioPct: receipt.compressionRatioPct,
          rawBytesProcessed: receipt.rawBytesProcessed,
          compressedBytesEmitted: receipt.compressedBytesEmitted,
          knightsIndexed: receipt.knightsIndexed,
          receiptJson: JSON.stringify(receipt),
        },
        update: {
          status: receipt.status,
          receiptJson: JSON.stringify(receipt),
        },
      });
    },
  };
}

export function createPrismaWhiteLabelAdapter(
  prismaClient?: PrismaClient,
): WhiteLabelPersistenceAdapter {
  const prisma = prismaClient ?? new PrismaClient({ log: ['error'] });
  return {
    async loadAll() {
      const rows = await prisma.whiteLabelRealm.findMany({
        orderBy: { createdAt: 'asc' },
        take: 128,
      });
      const bundles: WhiteLabelEnterpriseBundle[] = [];
      for (const row of rows) {
        try {
          bundles.push(JSON.parse(row.bundleJson) as WhiteLabelEnterpriseBundle);
        } catch {
          // Skip corrupt row
        }
      }
      return bundles;
    },
    async upsert(bundle) {
      await prisma.whiteLabelRealm.upsert({
        where: { realm: bundle.realm },
        create: {
          realm: bundle.realm,
          brandName: bundle.brandName,
          domain: bundle.domain,
          blueprintId: bundle.blueprintId,
          alexandriaSeal: bundle.alexandriaSeal,
          bundleJson: JSON.stringify(bundle),
        },
        update: {
          brandName: bundle.brandName,
          domain: bundle.domain,
          blueprintId: bundle.blueprintId,
          alexandriaSeal: bundle.alexandriaSeal,
          bundleJson: JSON.stringify(bundle),
        },
      });
    },
  };
}
