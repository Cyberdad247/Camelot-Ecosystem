#!/usr/bin/env bash
# SPDX-License-Identifier: MIT

# scripts/check_truth_state.sh
#
# Truth-state gate — "an untagged numeral is an unverifiable claim."
#
# Every numeric claim row (a markdown table row carrying a number + unit) in
# the tracked verification document must carry an explicit epistemic tag from
# the camelot-truth-state/1 enum (packages/contracts/truth-state.schema.json):
#
#   [T:PROVISIONAL] [T:FIXTURE]  [T:SIMULATED]  [T:OBSERVED]
#   [T:VERIFIED]    [T:DEGRADED] [T:STALE]      [T:UNKNOWN]
#   [T:DENIED]      [T:FAILED]
#
# Scope:
#   1. HARD   — docs/verification.md: the claim document this gate guards.
#   2. HARD   — truth-state.schema.json must exist and be catalogued in
#               packages/contracts/index.json (schema wiring can't rot).
#   3. ADVISORY — untagged-row count across the wider docs/ tree. Historical
#               reports predate the gate; the count is reported, not enforced,
#               until each report is re-tagged.
#
# Run directly from anywhere:  bash scripts/check_truth_state.sh
# Env:
#   PYTHON  interpreter to use for the catalog check (default: python).
#           On Windows git-bash: PYTHON=.venv/Scripts/python.exe bash scripts/...
#
# Exit codes:
#   0 — all hard checks pass (advisory findings do not fail the gate)
#   1 — one or more hard checks failed

set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || true)"
if [[ -z "${REPO_ROOT}" ]]; then
  echo "truth_state: ERROR — not inside a git repository" >&2
  exit 1
fi
cd "${REPO_ROOT}"

# Epistemic tag vocabulary — kept in lockstep with truth-state.schema.json
# (state enum). The tag appears anywhere on the row: `[T:VERIFIED] ...42 ms`.
TAG='\[T:(PROVISIONAL|FIXTURE|SIMULATED|OBSERVED|VERIFIED|DEGRADED|STALE|UNKNOWN|DENIED|FAILED)\]'

# A measurable claim: a markdown table row whose cell carries a number+unit.
UNIT='(MB|MiB|GB|GiB|ms|tok/s|gets/s|%)'
ROW="^[[:space:]]*\|.*[0-9]+(\.[0-9]+)?[[:space:]]*${UNIT}"

rc=0

# --- Check 2: the truth-state schema is wired into the catalog ---------------
SCHEMA="packages/contracts/truth-state.schema.json"
INDEX="packages/contracts/index.json"
if [[ ! -f "${SCHEMA}" ]]; then
  echo "[FAIL] ${SCHEMA} missing"
  rc=1
elif ! grep -q '"file": "truth-state.schema.json"' "${INDEX}"; then
  echo "[FAIL] truth-state.schema.json not listed in ${INDEX}"
  rc=1
else
  echo "[ OK ] truth-state schema present and catalogued"
fi

# --- Check 1: hard gate on docs/verification.md ------------------------------
VERIFY_DOC="docs/verification.md"
if [[ ! -f "${VERIFY_DOC}" ]]; then
  echo "[FAIL] ${VERIFY_DOC} missing"
  rc=1
else
  # grep exits 1 when nothing matches; the pipeline result is what matters.
  untagged="$(grep -nE "${ROW}" "${VERIFY_DOC}" | grep -vE "${TAG}" || true)"
  if [[ -n "${untagged}" ]]; then
    echo "[FAIL] ${VERIFY_DOC}: untagged numeric claim row(s):"
    echo "${untagged}"
    rc=1
  else
    echo "[ OK ] ${VERIFY_DOC}: every numeric claim row carries [T:...]"
  fi
fi

# --- Check 3: advisory sweep over the wider docs tree ------------------------
if [[ -d docs ]]; then
  count="$(grep -REn "${ROW}" docs --include='*.md' 2>/dev/null \
    | grep -vE "${TAG}" | wc -l | tr -d ' ')"
  echo "[INFO] advisory: ${count} untagged numeric row(s) under docs/ (historical, non-blocking)"
fi

if [[ "${rc}" -ne 0 ]]; then
  echo "TRUTH-STATE GATE FAILED — an untagged numeral is an unverifiable claim."
  exit 1
fi
echo "TRUTH-STATE GATE PASSED."
exit 0
