#!/usr/bin/env sh
# SPDX-License-Identifier: MIT
# Camelot-OS VMAX — Blue-Green / Atomic Symlink Deploy Gate for vps-camelot-hub (KVM563).
# Global Law 6 (Zero Python) & Global Law 3 (8 GB Server Cap).
set -eu

BASE_DIR="${CAMELOT_VPS_ROOT:-/opt/camelot-os}"
RELEASES_DIR="${BASE_DIR}/releases"
CURRENT_LINK="${BASE_DIR}/current"
SERVICE_NAME="${BIFROST_SERVICE_NAME:-camelot-bifrost}"
HEALTH_BASE="${BIFROST_HEALTH_URL:-http://127.0.0.1:3001}"
TS="$(date -u +%Y%m%dT%H%M%SZ)"
NEW_RELEASE="${RELEASES_DIR}/${TS}"

PREV_RELEASE=""
if [ -L "${CURRENT_LINK}" ]; then
  PREV_RELEASE="$(readlink -f "${CURRENT_LINK}")"
fi

echo "[deploy-bluegreen] Staging release ${NEW_RELEASE}..."
mkdir -p "${RELEASES_DIR}"
git clone --depth 1 "${CAMELOT_GIT_URL:-https://github.com/Cyberdad247/Camelot-Ecosystem.git}" "${NEW_RELEASE}"

cd "${NEW_RELEASE}"
echo "[deploy-bluegreen] Running pre-switch verification gates..."
npm ci --prefer-offline
npm --prefix apps/bifrost run prisma:generate
npm --prefix apps/bifrost run typecheck
npm --prefix apps/bifrost run test
npm --prefix apps/bifrost run build

echo "[deploy-bluegreen] Atomically switching ${CURRENT_LINK} -> ${NEW_RELEASE}..."
ln -sfn "${NEW_RELEASE}" "${CURRENT_LINK}.next"
mv -Tf "${CURRENT_LINK}.next" "${CURRENT_LINK}"
systemctl restart "${SERVICE_NAME}"

rollback() {
  echo "[deploy-bluegreen] SMOKE CHECK FAILED — rolling back to ${PREV_RELEASE}!" >&2
  if [ -n "${PREV_RELEASE}" ] && [ -d "${PREV_RELEASE}" ]; then
    ln -sfn "${PREV_RELEASE}" "${CURRENT_LINK}.rollback"
    mv -Tf "${CURRENT_LINK}.rollback" "${CURRENT_LINK}"
    systemctl restart "${SERVICE_NAME}"
  fi
  exit 1
}

sleep 3
curl -fsS "${HEALTH_BASE}/health" >/dev/null || rollback
curl -fsS "${HEALTH_BASE}/api/bifrost/worldtree/health" >/dev/null || rollback
curl -fsS "${HEALTH_BASE}/v1/whitelabel/blueprints" >/dev/null || rollback

echo "[deploy-bluegreen] PASS — ${SERVICE_NAME} healthy on ${NEW_RELEASE}"
# Keep only the 3 most recent releases to respect VPS disk & Law 3
ls -1dt "${RELEASES_DIR}"/* | tail -n +4 | xargs -r rm -rf
