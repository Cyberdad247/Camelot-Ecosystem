#!/usr/bin/env node
// SPDX-License-Identifier: MIT
//
// Biome ratchet: the lint backlog may shrink but not grow. Same idea as the
// "Python lint ratchet" job in verify_os.yml.
//
// `npm run lint` still reports everything. This script fails only when the
// number of errors goes above the baseline, or when Biome itself breaks.
// When you fix lint errors, lower BASELINE to the number this script prints.

import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const BASELINE = 1962;

const biome = createRequire(import.meta.url).resolve('@biomejs/biome/bin/biome');
const run = spawnSync(
  process.execPath,
  [biome, 'check', '.', '--reporter=json', '--max-diagnostics=20000'],
  { encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 },
);

let report;
try {
  report = JSON.parse(run.stdout);
} catch {
  console.error('Biome did not return a report, so nothing was checked.');
  console.error(run.error?.message ?? run.stderr);
  process.exit(2);
}

const errors = report.summary?.errors;
if (!Number.isInteger(errors)) {
  console.error('Biome returned a report without an error count.');
  process.exit(2);
}

console.log(`Biome errors: ${errors} (baseline: ${BASELINE})`);

if (errors > BASELINE) {
  const byFile = new Map();
  for (const item of report.diagnostics) {
    if (item.severity !== 'error') continue;
    const file = item.location?.path?.file ?? 'unknown';
    byFile.set(file, (byFile.get(file) ?? 0) + 1);
  }
  console.error(`::error::${errors - BASELINE} new Biome error(s). Run "npm run lint" on your files.`);
  console.error('Files with the most errors:');
  for (const [file, count] of [...byFile].sort((a, b) => b[1] - a[1]).slice(0, 15)) {
    console.error(`  ${count}  ${file}`);
  }
  process.exit(1);
}

if (errors < BASELINE) console.log(`Backlog went down. Lower BASELINE to ${errors}.`);
