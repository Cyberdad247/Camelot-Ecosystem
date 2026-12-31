#!/data/data/com.termux/files/usr/bin/bash
# SPDX-License-Identifier: MIT
# Camelot-OS S26 Termux boot hook.
# Install to ~/.termux/boot/camelot-s26-boot.sh (use
# scripts/termux_s26_voice_orb_bootstrap.sh).
#
# Safe at early boot:
#   - log rotation keeps boot.log, boot.log.1 .. boot.log.3 and never rotates
#     a missing or empty log
#   - a missing sqlite3 is a warning, not a failure
#   - service start is skipped when the binary is absent or already running

set -u

CAMELOT_HOME="${CAMELOT_HOME:-$HOME/.camelot}"
CAMELOT_BIN_DIR="${CAMELOT_BIN_DIR:-$HOME/bin}"
LOG_DIR="$CAMELOT_HOME/logs"
LOG="$LOG_DIR/boot.log"
PID_DIR="$CAMELOT_HOME/run"
ROTATE_KEEP=3

mkdir -p "$LOG_DIR" "$PID_DIR" 2>/dev/null

rotate_log() {
  # Nothing to rotate when the log is missing or empty.
  if [ ! -f "$LOG" ]; then
    : > "$LOG" 2>/dev/null
    return 0
  fi
  if [ ! -s "$LOG" ]; then
    return 0
  fi
  # Drop the oldest generation, then shift .2 -> .3, .1 -> .2, log -> .1.
  i=$ROTATE_KEEP
  while [ "$i" -ge 2 ]; do
    prev=$((i - 1))
    if [ -f "$LOG.$prev" ]; then
      mv -f "$LOG.$prev" "$LOG.$i" 2>/dev/null
    fi
    i=$((i - 1))
  done
  mv -f "$LOG" "$LOG.1" 2>/dev/null
  : > "$LOG" 2>/dev/null
}

log() {
  printf '%s %s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z' 2>/dev/null || echo boot)" "$*" >> "$LOG" 2>/dev/null
}

rotate_log
log "boot hook start (home=$CAMELOT_HOME bin=$CAMELOT_BIN_DIR)"

if command -v sqlite3 >/dev/null 2>&1; then
  log "sqlite3 present"
else
  log "WARN sqlite3 missing; skipping local KBA index step"
fi

if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock 2>/dev/null && log "wake-lock acquired"
fi

start_service() {
  name="$1"
  bin="$CAMELOT_BIN_DIR/$name"
  pidfile="$PID_DIR/$name.pid"
  if [ ! -x "$bin" ]; then
    log "WARN $name binary missing at $bin; skipped"
    return 0
  fi
  if [ -f "$pidfile" ]; then
    oldpid="$(cat "$pidfile" 2>/dev/null || true)"
    if [ -n "$oldpid" ] && kill -0 "$oldpid" 2>/dev/null; then
      log "$name already running (pid $oldpid)"
      return 0
    fi
    rm -f "$pidfile" 2>/dev/null
  fi
  nohup "$bin" >> "$LOG_DIR/$name.log" 2>&1 &
  newpid=$!
  echo "$newpid" > "$pidfile"
  log "started $name (pid $newpid)"
}

if [ "${CAMELOT_SKIP_SERVICES:-0}" = "1" ]; then
  log "CAMELOT_SKIP_SERVICES=1; service start skipped"
else
  start_service s26-uplink
  start_service s26-voice-orb
fi

log "boot hook done"
exit 0
