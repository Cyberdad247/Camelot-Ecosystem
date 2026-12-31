#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Run `go test -race ./...` for every Camelot-OS Go module touched by the
# Alpha-Omega reforge. The race detector needs cgo and a C compiler.
# Exit codes: 0 pass, 1 test failure, 2 race detector unavailable.
set -u

cd "$(dirname "$0")/.."

MODULES=(
  "01_KERNEL/sonus"
  "01_KERNEL/sentinel"
  "01_KERNEL/bifrost"
  "cmd/bifrost-router"
  "cmd/hermes-prime"
  "cmd/s26-uplink"
  "cmd/s26-voice-orb"
  "cmd/camelot-doctor"
  "cmd/camelot-loadtest"
)

if [ "$(go env CGO_ENABLED)" != "1" ] || ! command -v gcc >/dev/null 2>&1 && ! command -v cc >/dev/null 2>&1 && ! command -v clang >/dev/null 2>&1; then
  echo "SKIP: go test -race needs cgo and a C compiler (gcc/cc/clang)." >&2
  echo "Install a C compiler, then re-run: $0" >&2
  exit 2
fi

fail=0
for m in "${MODULES[@]}"; do
  echo "== go test -race ./... ($m)"
  if ! (cd "$m" && go test -race ./...); then
    fail=1
  fi
done

if [ "$fail" -ne 0 ]; then
  echo "race checks FAILED" >&2
  exit 1
fi
echo "race checks OK (${#MODULES[@]} modules)"
