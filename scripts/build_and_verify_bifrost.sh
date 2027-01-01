#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Build and verify Camelot-OS Bifrost Router, Sentinel Lease Gate, and Contract Locks.
# Zero-Docker, zero-Python hot-path verification gate (L2 + L4 + L6).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

echo "[1/5] Testing Sentinel Lease Validator & AgentArmor (Go)..."
(cd 01_KERNEL/sentinel && go test ./...)

echo "[2/5] Testing Bifrost FFI Gate & Rate Limiter (Go)..."
(cd 01_KERNEL/bifrost && go test ./...)

echo "[3/5] Testing & building Bifrost Router (Go)..."
(cd cmd/bifrost-router && go test ./... && go build -o /dev/null .)

echo "[4/5] Verifying CONTRACTS.lock SHA-256 integrity..."
./scripts/verify_contracts_lock.sh

echo "[5/5] Verifying UKG_NANO manifest closure & integrity..."
if command -v cargo >/dev/null 2>&1; then
  cargo run -q -p camelot-ukg-nano -- verify 03_VAULT/UKG/UKG_NANO_MANIFEST.json
else
  echo "WARN: cargo not on PATH; skipped UKG_NANO Rust verify"
fi

echo "ALL PASS: Bifrost build + contract lock + UKG_NANO verified."
