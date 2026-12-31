#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Install the Camelot-OS S26 boot hook on a Termux device and build the
# arm64 Go binaries (s26-uplink, s26-voice-orb) when Go is available.
#
# Usage:
#   scripts/termux_s26_voice_orb_bootstrap.sh [--print-only]
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DRY_RUN=0
if [ "${1:-}" = "--print-only" ]; then
  DRY_RUN=1
fi

BOOT_HOOK_SRC="$REPO_ROOT/scripts/camelot-s26-boot.sh"
TERMUX_HOME="${HOME}"
BOOT_DIR="$TERMUX_HOME/.termux/boot"
BIN_DIR="$TERMUX_HOME/.camelot/bin"

run() {
  if [ "$DRY_RUN" = "1" ]; then
    echo "[dry-run] $*"
  else
    "$@"
  fi
}

echo "Camelot-OS S26 Termux bootstrap"
run mkdir -p "$BOOT_DIR" "$BIN_DIR" "$TERMUX_HOME/.camelot/logs"
run cp "$BOOT_HOOK_SRC" "$BOOT_DIR/camelot-s26-boot.sh"
run chmod 0755 "$BOOT_DIR/camelot-s26-boot.sh"

if command -v go >/dev/null 2>&1; then
  for cmd in s26-uplink s26-voice-orb; do
    echo "building $cmd (linux/arm64)..."
    if [ "$DRY_RUN" = "1" ]; then
      echo "[dry-run] (cd $REPO_ROOT/cmd/$cmd && GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go build -o $BIN_DIR/$cmd .)"
    else
      (cd "$REPO_ROOT/cmd/$cmd" && GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go build -o "$BIN_DIR/$cmd" .)
    fi
  done
else
  echo "WARN: go not found; install with 'pkg install golang' and re-run, or copy binaries manually to $BIN_DIR"
fi

cat <<EOF
Done.
Next steps on the device:
  1. Install Termux:Boot and run it once.
  2. pkg install termux-services sqlite   # optional sqlite3
  3. Copy binaries to $BIN_DIR if Go was not available:
       s26-uplink, s26-voice-orb
  4. Reboot; the hook logs to ~/.camelot/logs/boot.log
EOF
