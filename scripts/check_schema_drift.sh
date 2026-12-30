#!/usr/bin/env bash
# SPDX-License-Identifier: MIT

# scripts/check_schema_drift.sh
#
# Contract schema drift gate — the catalog is a three-way contract:
# files on disk, the index.json catalogue, and the schema_version each schema
# publishes inside its own body. This gate fails when any of them disagree:
#
#   1. Meta-validation + catalog conformance (delegates to
#      harness/contracts/validate_contract_schemas.py): every *.schema.json
#      is valid against the Draft 2020-12 meta-schema, listed exactly once in
#      index.json, with a matching $id URI — no orphans, no missing entries.
#   2. schema_version drift: an index entry whose schema_version disagrees
#      with the `const` published in the schema body (a rename that updates
#      one side but not the other).
#
# Run directly from anywhere:  bash scripts/check_schema_drift.sh
# Env:
#   PYTHON  interpreter to use (default: python).
#           On Windows git-bash: PYTHON=.venv/Scripts/python.exe bash scripts/...
#
# Exit codes:
#   0 — catalog and schemas agree
#   1 — drift detected (or meta-validation failed)

set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || true)"
if [[ -z "${REPO_ROOT}" ]]; then
  echo "schema_drift: ERROR — not inside a git repository" >&2
  exit 1
fi
cd "${REPO_ROOT}"

PY="${PYTHON:-python}"
# WSL/git-bash fallback: `python` may not exist on PATH; try python3 next.
if ! command -v "${PY}" >/dev/null 2>&1; then
  if command -v python3 >/dev/null 2>&1; then
    PY=python3
  else
    echo "schema_drift: ERROR — no python interpreter found (set PYTHON)" >&2
    exit 1
  fi
fi
rc=0

# --- Check 1: meta-validation + index.json ↔ disk conformance ---------------
if ! "${PY}" harness/contracts/validate_contract_schemas.py; then
  rc=1
fi

# --- Check 2: index schema_version vs in-schema const ------------------------
if ! "${PY}" - <<'PY'
import json
import pathlib
import sys

root = pathlib.Path("packages/contracts")
index = json.loads((root / "index.json").read_text(encoding="utf-8"))
drift = []
for entry in index["schemas"]:
    path = root / entry["file"]
    if not path.exists():
        continue  # already reported by validate_contract_schemas.py
    body = json.loads(path.read_text(encoding="utf-8"))
    const = body.get("properties", {}).get("schema_version", {}).get("const")
    if const is not None and const != entry.get("schema_version"):
        drift.append(
            f"{entry['file']}: index={entry.get('schema_version')!r} "
            f"schema={const!r}"
        )
if drift:
    print("schema_version drift detected:")
    for line in drift:
        print(f"  {line}")
    sys.exit(1)
print(f"schema_version catalog consistent ({len(index['schemas'])} entries)")
PY
then
  rc=1
fi

if [[ "${rc}" -ne 0 ]]; then
  echo "SCHEMA DRIFT GATE FAILED — fix packages/contracts/ before merging."
  exit 1
fi
echo "SCHEMA DRIFT GATE PASSED."
exit 0
