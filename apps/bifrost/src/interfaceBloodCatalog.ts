// SPDX-License-Identifier: MIT
// Read-only catalog endpoint for the curated awesome-blood picks (CC0 list).
// Serves local L3 metadata only; no network fetch, no linked project is run.

import fs from 'node:fs';
import path from 'node:path';
import { type Request, type RequestHandler, Router } from 'express';
import { isLoopbackOrTailnetIp } from './interface_router';

export interface BloodCatalogEntry {
  name: string;
  url: string;
  author: string | null;
  description: string;
  loc: number | null;
  category: string;
  relevance: number;
}

export interface BloodCatalog {
  schemaVersion: 'blood-awesome/1';
  generatedAt: string;
  source: { repo: string; license: string; files: string[] };
  totals: { parsedEntries: number; categories: number; picks: number };
  categoryCounts: Record<string, number>;
  picks: BloodCatalogEntry[];
  note: string;
}

export interface InterfaceBloodCatalogOptions {
  catalogPath?: string;
  repoRoot?: string;
  requireOperator?: RequestHandler;
  tailnetGuard?: boolean;
}

export function resolveBloodCatalogPath(repoRoot?: string): string {
  if (process.env.CAMELOT_BLOOD_CATALOG_PATH) return process.env.CAMELOT_BLOOD_CATALOG_PATH;
  const root = repoRoot ?? process.env.CAMELOT_REPO_ROOT ?? path.resolve(__dirname, '../../..');
  return path.join(
    root,
    '03_VAULT',
    'runtime_state',
    'open_notebook',
    'blood_awesome_catalog.json',
  );
}

function isLoopbackOrTailnet(req: Request): boolean {
  return isLoopbackOrTailnetIp(req.ip ?? req.socket.remoteAddress);
}

function isCatalog(value: unknown): value is BloodCatalog {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<BloodCatalog>;
  return (
    record.schemaVersion === 'blood-awesome/1' &&
    typeof record.generatedAt === 'string' &&
    Array.isArray(record.picks) &&
    Boolean(record.totals) &&
    typeof record.totals?.parsedEntries === 'number'
  );
}

export function loadBloodCatalog(catalogPath: string): BloodCatalog | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(catalogPath, 'utf8')) as unknown;
    return isCatalog(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function createInterfaceBloodCatalogRouter(
  options: InterfaceBloodCatalogOptions = {},
): Router {
  const router = Router();
  const catalogPath = options.catalogPath ?? resolveBloodCatalogPath(options.repoRoot);
  const tailnetGuard = options.tailnetGuard ?? true;

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (tailnetGuard && !isLoopbackOrTailnet(req)) {
      res.status(403).json({
        error: 'TAILNET_ONLY',
        code: 'DENIED_POLICY',
        message: 'Interface catalog routes are limited to loopback and Tailscale clients.',
      });
      return;
    }
    next();
  });

  router.get('/catalog', (_req, res) => {
    const catalog = loadBloodCatalog(catalogPath);
    if (!catalog) {
      res.status(503).json({
        error: 'CATALOG_UNAVAILABLE',
        code: 'CATALOG_UNAVAILABLE',
        message: 'Run node scripts/sync-awesome-blood.mjs to build the local catalog.',
        secretsSerialized: false,
      });
      return;
    }
    res.status(200).json({
      schemaVersion: catalog.schemaVersion,
      generatedAt: catalog.generatedAt,
      source: catalog.source,
      totals: catalog.totals,
      categoryCounts: catalog.categoryCounts,
      picks: catalog.picks.map((pick) => ({
        name: pick.name,
        url: pick.url,
        author: pick.author,
        description: pick.description,
        loc: pick.loc,
        category: pick.category,
      })),
      note: catalog.note,
      secretsSerialized: false,
    });
  });

  return router;
}
