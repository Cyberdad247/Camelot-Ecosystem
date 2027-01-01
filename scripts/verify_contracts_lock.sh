#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Verify CONTRACTS.lock against the tracked contract files.
# Usage:
#   ./scripts/verify_contracts_lock.sh            # check (default)
#   ./scripts/verify_contracts_lock.sh --generate # rewrite CONTRACTS.lock
set -euo pipefail

cd "$(dirname "$0")/.."

LOCK="CONTRACTS.lock"
FILES=(
  "camelot-dag-bootstrap.toml"
  "01_KERNEL/sonus/testdata/sac_frames.txt"
  "crates/camelot-sonus/src/golay.rs"
  "crates/camelot-sonus/src/sac_frame.rs"
  "crates/camelot-sonus-pill/src/lib.rs"
  "crates/pill-runner/src/main.rs"
  "01_KERNEL/sonus/sac_frame.go"
  "01_KERNEL/sentinel/lease_validator.go"
  "01_KERNEL/sentinel/agent_armor.go"
  "01_KERNEL/sentinel/revocation_store.go"
  "01_KERNEL/bifrost/ffi_gate.go"
  "01_KERNEL/bifrost/ratelimit.go"
  "cmd/bifrost-router/main.go"
  "cmd/hermes-prime/camelot_vps_hub_hermes_prime.go"
  "cmd/s26-uplink/main.go"
  "cmd/s26-voice-orb/main.go"
  "cmd/s26-voice-orb/reuseport_linux.go"
  "cmd/s26-voice-orb/reuseport_other.go"
  "cmd/camelot-doctor/main.go"
  "cmd/camelot-loadtest/main.go"
  "systemd/camelot-vps.slice"
  "systemd/camelot-bifrost-router.service"
  "systemd/camelot-hermes-relay.service"
  "systemd/camelot-s26-uplink.service"
  "systemd/camelot-s26-voice-orb.service"
  "systemd/camelot-doctor.service"
  "systemd/camelot-hermes-wal-verify.service"
  "systemd/camelot-doctor.timer"
  "scripts/build_and_verify_bifrost.sh"
  "03_VAULT/UKG/UKG_NANO_MANIFEST.json"
  ".github/workflows/go-race.yml"
)

canon() {
  echo "# SPDX-License-Identifier: MIT"
  echo "# SHA-256 lock over Camelot-OS contract files."
  echo "# Regenerate with: ./scripts/verify_contracts_lock.sh --generate"
  for f in "${FILES[@]}"; do
    if [ ! -f "$f" ]; then
      echo "missing: $f" >&2
      exit 1
    fi
    sha256sum "$f"
  done
}

if [ "${1:-}" = "--generate" ]; then
  canon > "$LOCK"
  echo "wrote $LOCK"
  exit 0
fi

if [ ! -f "$LOCK" ]; then
  echo "CONTRACTS.lock is missing; run --generate" >&2
  exit 1
fi

tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
canon > "$tmp"
if ! diff -u "$LOCK" "$tmp"; then
  echo "CONTRACTS.lock drift detected; run ./scripts/verify_contracts_lock.sh --generate" >&2
  exit 1
fi
echo "CONTRACTS.lock OK (${#FILES[@]} files)"
