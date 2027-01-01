#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Validate the Cybertronia interface-node D.A.G.:
//   - dependency edges in bootstrap.md must match tasks.md Depends on column
//   - task ids referenced by either file must exist
//   - the dependency graph must stay acyclic
// Usage: node scripts/check-interface-dag.mjs [repo-root]
// Exit 0 when the graph is in sync, 1 on drift or parse error.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_ROOT;
const docsDir = path.join(root, 'docs', 'architecture', 'cybertronia_interface_node');
const tasksPath = path.join(docsDir, 'tasks.md');
const bootstrapPath = path.join(docsDir, 'bootstrap.md');

function fail(message) {
  console.error(`interface dag DRIFT: ${message}`);
  process.exitCode = 1;
}

function readDoc(filePath, label) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    fail(`cannot read ${label} at ${filePath}: ${err.message}`);
    return null;
  }
}

function parseTasks(markdown) {
  const tasks = new Map();
  for (const line of markdown.split(/\r?\n/)) {
    const match = line.match(/^\|\s*\*\*(T\d+)\*\*\s*\|/);
    if (!match) continue;
    const cells = line.split('|').map((cell) => cell.trim());
    // | **ID** | Task | Owner | Target files | Depends on | Wave | Status |
    const id = cells[1].replace(/\*/g, '').trim();
    const depsCell = cells[5] ?? '';
    const waveCell = cells[6] ?? '';
    const statusCell = cells[7] ?? '';
    const dependsOn = [...depsCell.matchAll(/T\d+/g)].map((m) => m[0]);
    const wave = Number.parseInt(waveCell, 10);
    if (tasks.has(id)) {
      fail(`duplicate task id ${id} in tasks.md`);
      continue;
    }
    tasks.set(id, {
      id,
      dependsOn,
      wave: Number.isFinite(wave) ? wave : null,
      status: statusCell,
    });
  }
  if (tasks.size === 0) {
    fail('no task rows found in tasks.md (expected | **T..** | rows)');
  }
  return tasks;
}

function parseBootstrapEdges(markdown) {
  const edges = new Set();
  for (const line of markdown.split(/\r?\n/)) {
    const match = line.match(/^\s*(T\d+)\s*-->\s*(T\d+)\s*$/);
    if (!match) continue;
    edges.add(`${match[1]}->${match[2]}`);
  }
  return edges;
}

function checkTasks(tasks) {
  const known = new Set(tasks.keys());
  const allEdges = new Set();
  for (const task of tasks.values()) {
    if (!['TODO', 'DOING', 'BLOCKED', 'DONE'].includes(task.status)) {
      fail(`task ${task.id} has unknown status "${task.status}" in tasks.md`);
    }
    for (const dep of task.dependsOn) {
      if (!known.has(dep)) {
        fail(`task ${task.id} depends on unknown task ${dep} in tasks.md`);
        continue;
      }
      if (dep === task.id) {
        fail(`task ${task.id} depends on itself in tasks.md`);
        continue;
      }
      const edge = `${dep}->${task.id}`;
      if (allEdges.has(edge)) fail(`duplicate edge ${edge} in tasks.md`);
      allEdges.add(edge);
    }
  }
  // Acyclic check (Kahn). Also detects wave-level drift when waves are present.
  const indegree = new Map([...tasks.keys()].map((id) => [id, 0]));
  const children = new Map([...tasks.keys()].map((id) => [id, []]));
  for (const edge of allEdges) {
    const [from, to] = edge.split('->');
    children.get(from).push(to);
    indegree.set(to, indegree.get(to) + 1);
  }
  const queue = [...indegree.entries()].filter(([, deg]) => deg === 0).map(([id]) => id);
  let visited = 0;
  while (queue.length > 0) {
    const id = queue.shift();
    visited++;
    for (const child of children.get(id)) {
      const next = indegree.get(child) - 1;
      indegree.set(child, next);
      if (next === 0) queue.push(child);
    }
  }
  if (visited !== tasks.size) {
    fail('tasks.md dependency graph contains a cycle');
  }
  return allEdges;
}

function main() {
  const tasksMarkdown = readDoc(tasksPath, 'tasks.md');
  const bootstrapMarkdown = readDoc(bootstrapPath, 'bootstrap.md');
  if (tasksMarkdown === null || bootstrapMarkdown === null) return;

  const tasks = parseTasks(tasksMarkdown);
  const expectedEdges = checkTasks(tasks);
  const bootstrapEdges = parseBootstrapEdges(bootstrapMarkdown);

  if (bootstrapEdges.size === 0) {
    fail('no dependency edges (Txx --> Tyy) found in bootstrap.md');
    return;
  }

  const known = new Set(tasks.keys());
  for (const edge of bootstrapEdges) {
    const [from, to] = edge.split('->');
    if (!known.has(from)) fail(`bootstrap.md edge ${edge} uses unknown source task ${from}`);
    if (!known.has(to)) fail(`bootstrap.md edge ${edge} uses unknown target task ${to}`);
  }

  const missing = [...expectedEdges].filter((edge) => !bootstrapEdges.has(edge)).sort();
  const extra = [...bootstrapEdges].filter((edge) => !expectedEdges.has(edge)).sort();
  if (missing.length > 0) {
    fail(`bootstrap.md is missing ${missing.length} edge(s): ${missing.join(', ')}`);
  }
  if (extra.length > 0) {
    fail(`bootstrap.md has ${extra.length} extra edge(s): ${extra.join(', ')}`);
  }

  if (!process.exitCode) {
    console.log(
      `interface dag OK (${tasks.size} tasks, ${expectedEdges.size} edges match bootstrap.md)`,
    );
  }
}

main();
