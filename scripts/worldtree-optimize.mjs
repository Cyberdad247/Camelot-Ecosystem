#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Camelot-OS Living World Tree CloudBrain Optimizer CLI (Global Law 6: Zero Python).
// Usage:
//   node scripts/worldtree-optimize.mjs [--sweep] [--apply] [--rollup] [--verify] [--json]

import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const worldtree = require(path.join(repoRoot, 'apps', 'bifrost', 'dist', 'worldtree'));

const args = new Set(process.argv.slice(2));
const doApply = args.has('--apply');
const doConsolidateFleet = args.has('--consolidate-fleet');
const doRollup = args.has('--rollup');
const doCicd = args.has('--cicd');
const doVerify = args.has('--verify') || !args.has('--no-verify');
const asJson = args.has('--json');

async function main() {
  const cascade = worldtree.createEnvironmentWorldTreeCascade();
  const optimizer = new worldtree.WorldTreeLivingOptimizer(cascade);
  const cicd = new worldtree.OpenNotebookMemoryCiCd(cascade, optimizer);

  try {
    const beforeSweep = await optimizer.runCloudBrainSweep();
    let reconcileResult = null;
    let fleetPlan = null;
    let afterSweep = null;
    let approvedProposals = [];

    if (doConsolidateFleet) {
      const fs = require('node:fs');
      const manifest = cascade.loadManifest(true);
      if (manifest) {
        fleetPlan = worldtree.consolidateFleetToRelatableHubs(manifest);
        const manifestPath = cascade.manifestPath;
        const tmpPath = `${manifestPath}.fleet.tmp`;
        fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2), 'utf8');
        fs.renameSync(tmpPath, manifestPath);
        cascade.invalidateCache(true);
      }
    }

    if (doApply) {
      reconcileResult = optimizer.reconcileManifest(true);
      for (const prop of optimizer.listProposals('PENDING_HITL')) {
        if (
          prop.kind === 'MERGE_LIKEWISE_NOTEBOOKS' ||
          prop.kind === 'DETACH_ROOT_UUID'
        ) {
          const executed = await optimizer.approveProposal(
            prop.proposalId,
            'Approved via scripts/worldtree-optimize.mjs --apply (Anya L7 Iron Gate)',
          );
          approvedProposals.push({
            proposalId: executed.proposalId,
            kind: executed.kind,
            status: executed.status,
            targetTitle: executed.targetTitle,
          });
        }
      }
      afterSweep = await optimizer.runCloudBrainSweep();
    }

    const rollupReceipt = doRollup ? await optimizer.rollupRootTissue() : null;
    const cicdReceipt = doCicd
      ? await cicd.runPipeline({
          trigger: 'manual',
          autoReconcileManifest: doApply,
          promoteToCloudBrain: false,
        })
      : null;
    const verifyReceipt = doVerify ? await optimizer.verifyOptimization() : null;

    const report = {
      timestamp: new Date().toISOString(),
      cleanThreshold: optimizer.cleanThreshold,
      before: beforeSweep.audit
        ? {
            totalNotebooks: beforeSweep.audit.totalNotebooks,
            overCleanThreshold50: beforeSweep.audit.overCleanThresholdCount,
            overMitosis225: beforeSweep.audit.overMitosisWarningCount,
            likewiseMergeGroups: beforeSweep.audit.likewiseMergeCandidates.length,
            rootUuidOverloads: beforeSweep.audit.rootUuidOverloads.length,
            staleManifestCount: beforeSweep.audit.staleManifestCount,
          }
        : null,
      reconcile: reconcileResult,
      fleetConsolidation: fleetPlan,
      approvedProposals,
      after: afterSweep?.audit
        ? {
            totalNotebooks: afterSweep.audit.totalNotebooks,
            overCleanThreshold50: afterSweep.audit.overCleanThresholdCount,
            overMitosis225: afterSweep.audit.overMitosisWarningCount,
            likewiseMergeGroups: afterSweep.audit.likewiseMergeCandidates.length,
            rootUuidOverloads: afterSweep.audit.rootUuidOverloads.length,
            staleManifestCount: afterSweep.audit.staleManifestCount,
          }
        : null,
      rollup: rollupReceipt,
      cicd: cicdReceipt,
      verify: verifyReceipt
        ? {
            checked: verifyReceipt.checkedCount,
            optimized: verifyReceipt.optimizedCount,
            needsClean: verifyReceipt.needsCleanCount,
            needsMitosis: verifyReceipt.needsMitosisCount,
            liveRelayReachable: verifyReceipt.liveRelayReachable,
          }
        : null,
    };

    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log('=== Camelot-OS World Tree CloudBrain Optimizer ===');
      console.log(JSON.stringify(report, null, 2));
    }
  } finally {
    cicd.stop();
    optimizer.stop();
  }
}

main().catch((err) => {
  console.error('[worldtree-optimize] failed:', err);
  process.exit(1);
});
