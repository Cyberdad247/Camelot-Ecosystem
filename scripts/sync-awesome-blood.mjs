#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Sync a lean, curated catalog from ExtraBinoss/awesome-blood (CC0-1.0 list).
// Downloads README.md, LIBRARIES.md, and DEVELOPER_TOOLS.md, parses entries,
// and writes total counts plus picks relevant to the interface node / browser
// preview / CloudBrain stack. Linked projects keep their own licenses.
// No secrets are read or written. Stdlib only.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_PATH =
  process.env.AWESOME_BLOOD_CATALOG_PATH ??
  path.join(ROOT, '03_VAULT', 'runtime_state', 'open_notebook', 'blood_awesome_catalog.json');
const SOURCE_REPO = 'https://github.com/ExtraBinoss/awesome-blood';
const RAW_BASE = 'https://raw.githubusercontent.com/ExtraBinoss/awesome-blood/main';

const FILES = [
  { file: 'README.md', fallbackCategory: 'Apps' },
  { file: 'LIBRARIES.md', fallbackCategory: 'Libraries' },
  { file: 'DEVELOPER_TOOLS.md', fallbackCategory: 'Developer tools' },
];

const RELEVANT_PATTERN =
  /(browser|screenshot|markdown|mcp|redact|secret|toon\b|webpage|scrape|crawl|sqlite|html|pdf|reader|knowledge|vault|search|capture|automation|playwright|puppeteer|cookie|privacy|proxy|http client)/i;

const MAX_PICKS = 60;
// Projects the interface node wants to keep on its radar for review.
const WATCHLIST = [
  /blood-browser/i,
  /bloodspill/i,
  /cagemcp/i,
  /blood-mcp/i,
  /bloody-markitdown/i,
  /\btoon\b/i,
  /\bvein\b/i,
  /ksearch/i,
];

function categoryFromHeading(heading, fallback) {
  const clean = heading.replace(/^#+\s*/, '').replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu, '').trim();
  return clean || fallback;
}

function parseEntries(markdown, fallbackCategory) {
  const entries = [];
  let category = fallbackCategory;
  let current = null;
  const flush = () => {
    if (!current) return;
    const text = current.replace(/\s+/g, ' ').trim();
    const match = text.match(
      /^-\s+\[([^\]]+)\]\((https?:\/\/github\.com\/[^)]+)\)(?:\s*\(\[`?@?([^`\])]+)`?\]\([^)]*\)\))?\s*[—–-]\s*(.+)$/,
    );
    if (match) {
      const [, name, url, author, rest] = match;
      const locMatch = rest.match(/\s*·\s*`([\d,]+)\s+LOC`\s*$/i);
      const description = (locMatch ? rest.slice(0, locMatch.index) : rest).trim();
      entries.push({
        name: name.trim(),
        url: url.trim(),
        author: author ? author.trim().replace(/^@/, '') : null,
        description,
        loc: locMatch ? Number(locMatch[1].replace(/,/g, '')) : null,
        category,
      });
    }
    current = null;
  };
  for (const line of markdown.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^#{1,6}\s/.test(trimmed)) {
      flush();
      category = categoryFromHeading(trimmed, fallbackCategory);
      continue;
    }
    if (trimmed.startsWith('- [')) {
      flush();
      current = trimmed;
      continue;
    }
    if (current && trimmed && !trimmed.startsWith('...') && !trimmed.startsWith('**')) {
      current = `${current} ${trimmed}`;
    }
  }
  flush();
  return entries;
}

function relevanceScore(entry) {
  const hay = `${entry.name} ${entry.description}`;
  if (!RELEVANT_PATTERN.test(hay)) return 0;
  let score = 1;
  if (/blood-browser|browser|screenshot/i.test(hay)) score += 4;
  if (/mcp/i.test(hay)) score += 3;
  if (/secret|redact|privacy|security/i.test(hay)) score += 3;
  if (/markdown|toon|knowledge|vault|search|notes|reader/i.test(hay)) score += 2;
  if (/scrape|crawl|automation|pdf|html/i.test(hay)) score += 1;
  if (WATCHLIST.some((pattern) => pattern.test(hay))) score += 10;
  return score;
}

async function fetchText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`fetch ${url} failed HTTP ${res.status}`);
  return res.text();
}

async function main() {
  const all = [];
  const categoryCounts = {};
  for (const { file, fallbackCategory } of FILES) {
    const markdown = await fetchText(`${RAW_BASE}/${file}`);
    const entries = parseEntries(markdown, fallbackCategory);
    for (const entry of entries) {
      all.push(entry);
      categoryCounts[entry.category] = (categoryCounts[entry.category] ?? 0) + 1;
    }
  }
  const seen = new Set();
  const picks = all
    .map((entry) => ({ entry, score: relevanceScore(entry) }))
    .filter(({ entry, score }) => score > 0 && !seen.has(entry.url) && seen.add(entry.url))
    .sort((a, b) => b.score - a.score || (b.entry.loc ?? 0) - (a.entry.loc ?? 0))
    .slice(0, MAX_PICKS)
    .map(({ entry, score }) => ({
      name: entry.name,
      url: entry.url,
      author: entry.author,
      description: entry.description,
      loc: entry.loc,
      category: entry.category,
      relevance: score,
    }));

  const catalog = {
    schemaVersion: 'blood-awesome/1',
    generatedAt: new Date().toISOString(),
    source: {
      repo: SOURCE_REPO,
      license: 'CC0-1.0 (list only; linked projects keep their own licenses)',
      files: FILES.map((f) => `${RAW_BASE}/${f.file}`),
    },
    totals: {
      parsedEntries: all.length,
      categories: Object.keys(categoryCounts).length,
      picks: picks.length,
    },
    categoryCounts,
    picks,
    note: 'Catalog metadata only. No linked project is vendored, installed, or endorsed. Review license and security before any use.',
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  const tmp = path.join(os.tmpdir(), `blood-awesome-catalog-${process.pid}.json`);
  fs.writeFileSync(tmp, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, OUT_PATH);
  console.log(
    JSON.stringify(
      {
        saved: OUT_PATH,
        parsedEntries: catalog.totals.parsedEntries,
        categories: catalog.totals.categories,
        picks: catalog.totals.picks,
        topPicks: picks.slice(0, 8).map((p) => p.name),
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
