#!/usr/bin/env bash
# SPDX-License-Identifier: MIT

# scripts/check_conflict_markers.sh
#
# Conflict-marker gate — "two drafts stapled together is not a document."
#
# Fails if any tracked file in the working tree still contains unresolved
# merge conflict markers (`<<<<<<<`, `>>>>>>>`, `|||||||`). These markers
# once reached main unnoticed (vfs/.../soul.md), silently shipping both
# sides of a conflict to every consumer of that file.
#
# A lone `=======` line is NOT flagged on its own: in markdown it is a legal
# setext heading underline. The opening/closing markers are unambiguous.
#
# Run from anywhere:  bash scripts/check_conflict_markers.sh
# (pre-commit hook + CI step in .github/workflows/harness-gate.yml)
#
# Exit codes: 0 clean, 1 markers found, 2 not a git repo.

set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || true)"
if [[ -z "${REPO_ROOT}" ]]; then
  echo "conflict_markers: ERROR — not inside a git repository" >&2
  exit 2
fi
cd "${REPO_ROOT}"

# git grep (no rev) scans tracked files in the working tree; -I skips binary.
hits="$(git grep -nI -E '^(<{7}|>{7}|\|{7})' -- . 2>/dev/null || true)"

if [[ -n "${hits}" ]]; then
  echo "[FAIL] unresolved merge conflict marker(s):" >&2
  echo "${hits}" >&2
  echo "" >&2
  echo "Resolve the conflict (pick the canonical side, delete the markers)," >&2
  echo "then re-stage the file." >&2
  exit 1
fi

echo "[ OK ] no conflict markers in tracked files"
echo "CONFLICT-MARKER GATE PASSED."
exit 0
