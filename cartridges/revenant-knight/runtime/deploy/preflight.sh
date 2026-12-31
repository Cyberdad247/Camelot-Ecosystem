#!/bin/sh
# SPDX-License-Identifier: MIT
# Never starts containers or installs dependencies.
set -eu
for name in REVENANT_API_IMAGE REVENANT_WORKER_IMAGE; do
  case "$name" in
    REVENANT_API_IMAGE) value=${REVENANT_API_IMAGE:-};;
    REVENANT_WORKER_IMAGE) value=${REVENANT_WORKER_IMAGE:-};;
  esac
  printf '%s' "$value" | grep -Eq '^[-a-zA-Z0-9._/:]+@sha256:[a-f0-9]{64}$' || { echo "$name must be digest-pinned" >&2; exit 1; }
done
test "${REVENANT_WORKER_IMAGE##*@}" = "${REVENANT_PROVIDER_BUILD:-}" || { echo "Provider build digest must match worker image" >&2; exit 1; }
printf '%s' "${REVENANT_TENANT:-}" | grep -Eq '^[a-z0-9][a-z0-9_-]{0,63}$'
test -d "${REVENANT_DATA_DIR:?required}"
test -f "${REVENANT_PUBLIC_KEY_FILE:?required}"
openssl pkey -pubin -in "$REVENANT_PUBLIC_KEY_FILE" -noout -text | grep -qi ED25519
command -v docker >/dev/null
docker compose -f "$(dirname "$0")/compose.yaml" config --quiet
echo "Configuration preflight passed; still require isolation, resource and live provider acceptance tests."
