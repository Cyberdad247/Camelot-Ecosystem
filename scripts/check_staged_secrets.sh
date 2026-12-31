#!/usr/bin/env bash
# SPDX-License-Identifier: MIT

# scripts/check_staged_secrets.sh
#
# Pre-commit / CI gate: refuse to stage, commit, or merge real-looking secrets.
#
# POSIX-ERE port of scripts/check_staged_secrets.py (the reference
# implementation, kept as an untracked design doc — Global Law 6 forbids
# committing new .py files repo-wide, so the gate itself ships as shell).
# Detection tiers and exemptions mirror the reference 1:1:
#
#   Tier 1 — vendor credential formats (high confidence): OpenAI sk-,
#            OpenRouter sk-or-v1-, Google/Gemini AIza, Groq gsk_, Resend re_,
#            Vercel vcp_, Tailscale tskey-, RedisCloud mem1_, DeepSeek
#            thk_live_, Context7 ctx7sk-, LiveKit LIVEKIT_API_KEY=, and
#            redis://user:password@ URLs.
#   Tier 2 — generic `key=value` / `key: value` assignment. Lines carrying a
#            placeholder marker (your-, example, placeholder, <...>, ${...,
#            {env:..., dummy, fake, ...) are ignored, and docs/, doc/,
#            harness/fixtures/ are exempt from this tier (docs legitimately
#            show password=... examples).
#
# Two deliberate extensions over the reference (both documented here because
# they widen exemptions, and both Tier-2-only — Tier 1 is unchanged):
#   - tests/ is exempt from Tier 2: test suites legitimately DEFINE synthetic
#     credentials (`password = "my-secret-password"` fixtures). Tier 1 still
#     scans tests, so a real vendor key pasted into a test is still caught.
#     Same rationale as the reference's docs/ exemption.
#   - a Tier-2 value that is a CODE EXPRESSION (contains `(` or `{`) is not a
#     literal credential: `token = base64.b64encode(...)` assigns a computed
#     value, it does not embed one. The reference regex flags this too.
#
# Exemptions (both tiers): template files (.env.example, *.example,
# *.template) and any path listed in scripts/.secret-gate-allowlist.
#
# Modes:
#   (default)           scan staged (index) content — pre-commit semantics
#   --paths <files...>  scan working-tree files (explicit list)
#   --base <ref>        scan files changed between <ref> and HEAD (three-dot
#                       diff) — CI merge/PR semantics. Runs Tier 1 only by
#                       default so the changed-file surface stays
#                       high-signal; add --with-generic to include Tier 2.
#
# Findings print file + line number ONLY — never the matched value.
#
# Exit codes: 0 clean / nothing to scan, 1 at least one finding.

set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || true)"
if [[ -z "${REPO_ROOT}" ]]; then
  echo "check_staged_secrets: ERROR — not inside a git repository" >&2
  exit 1
fi
cd "${REPO_ROOT}"

ALLOWLIST="scripts/.secret-gate-allowlist"

# ── Tier 1: vendor credential formats (POSIX ERE, GNU-grep compatible) ──────
TIER1=(
  "OpenAI|sk-(proj-)?[A-Za-z0-9]{32,}"
  "OpenRouter|sk-or-v1-[A-Za-z0-9]{32,}"
  "Google/Gemini|\bAIza[A-Za-z0-9_-]{35}\b"
  "Groq|\bgsk_[A-Za-z0-9]{20,}\b"
  "Resend|\bre_[A-Za-z0-9]{20,}\b"
  "Vercel|\bvcp_[A-Za-z0-9]{20,}\b"
  "Tailscale|\btskey-(auth|api)-[A-Za-z0-9-]{20,}\b"
  "RedisCloud|\bmem1_[A-Za-z0-9_=-]{20,}\b"
  "DeepSeek|\bthk_live_[A-Za-z0-9]{20,}\b"
  "Context7|\bctx7sk-[A-Za-z0-9-]{20,}\b"
  "LiveKit|\bLIVEKIT_API_(KEY|SECRET)[[:space:]]*=[[:space:]]*[A-Za-z0-9]{20,}"
  "Redis URL w/ password|redis://[^:[:space:]]+:[^@[:space:]]{8,}@"
)

# ── Tier 2: generic assignment ──────────────────────────────────────────────
TIER2_KEYS='password|passwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|auth[_-]?token'
TIER2_RE="\b(${TIER2_KEYS})\b[[:space:]]*[=:][[:space:]]*['\"]?[^[:space:]'\"]{16,}"

# Placeholder markers that make an assignment obviously not a secret.
# (Superset of the reference: {env:...} is an environment reference — a
# non-secret by construction — added so gates accept sanitized configs.)
PLACEHOLDER_RE='your[_-]|example|placeholder|changeme|redacted|replace[_-]|xxx+|dummy|test[_-]|fake|mock|\.\.\.|<[^>]+>|\$\{|\{env:|%s|[^[:alnum:]]null[^[:alnum:]]|[^[:alnum:]]none[^[:alnum:]]'

# Files exempt from Tier 2 (docs legitimately show `password=...` examples;
# tests legitimately define synthetic credential fixtures — Tier 1 still
# applies to both).
TIER2_EXEMPT_PREFIXES=("docs/" "doc/" "harness/fixtures/" "tests/")

mode="staged"
base_ref=""
with_generic=0
paths=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --paths)
      mode="paths"; shift
      # Collect file arguments until the next flag (so `--paths a b
      # --with-generic` parses correctly).
      while [[ $# -gt 0 && "$1" != --* ]]; do paths+=("$1"); shift; done
      ;;
    --base) mode="base"; base_ref="${2:?--base requires a ref}"; shift 2 ;;
    --with-generic) with_generic=1; shift ;;
    -h|--help)
      sed -n '2,35p' "$0" | sed 's/^# \{0,1\}//'
      exit 0 ;;
    *) echo "check_staged_secrets: unknown argument: $1" >&2; exit 2 ;;
  esac
done

# ── Exemption helpers ───────────────────────────────────────────────────────
is_template() {
  local name; name="$(basename "$1")"
  case "${name}" in
    .env.example|.env.template|.env.local.example) return 0 ;;
    *.example|*.template) return 0 ;;
    *) return 1 ;;
  esac
}

is_allowlisted() {
  [[ -f "${ALLOWLIST}" ]] || return 1
  local line
  while IFS= read -r line || [[ -n "${line}" ]]; do
    line="${line%%#*}"
    line="$(echo "${line}" | tr -d '[:space:]')"
    [[ -z "${line}" ]] && continue
    [[ "$1" == "${line}" ]] && return 0
  done < "${ALLOWLIST}"
  return 1
}

tier2_exempt() {
  local p="$1" prefix
  for prefix in "${TIER2_EXEMPT_PREFIXES[@]}"; do
    [[ "${p}" == "${prefix}"* ]] && return 0
  done
  return 1
}

# ── Target collection ───────────────────────────────────────────────────────
targets=()
case "${mode}" in
  staged)
    while IFS= read -r f; do [[ -n "${f}" ]] && targets+=("${f}"); done \
      < <(git diff --cached --name-only --diff-filter=ACMR 2>/dev/null || true)
    ;;
  paths)
    targets=("${paths[@]}")
    ;;
  base)
    if ! git rev-parse --verify -q "${base_ref}" >/dev/null; then
      echo "check_staged_secrets: unknown base ref '${base_ref}'" >&2
      exit 2
    fi
    while IFS= read -r f; do [[ -n "${f}" ]] && targets+=("${f}"); done \
      < <(git diff --name-only --diff-filter=ACMR "${base_ref}...HEAD" 2>/dev/null || true)
    ;;
esac

if [[ ${#targets[@]} -eq 0 ]]; then
  echo "check_staged_secrets: no ${mode} files — nothing to scan"
  exit 0
fi

tmpdir="$(mktemp -d)"
trap 'rm -rf "${tmpdir}"' EXIT

# ── Detection ───────────────────────────────────────────────────────────────
total=0
scanned=0

for path in "${targets[@]}"; do
  is_template "${path}" && continue
  is_allowlisted "${path}" && continue

  # Materialize content for this target.
  case "${mode}" in
    staged)
      content="$(git show ":${path}" 2>/dev/null || true)"
      ;;
    *)
      content="$(cat "${path}" 2>/dev/null || true)"
      ;;
  esac
  [[ -z "${content}" ]] && continue

  cf="${tmpdir}/content"
  printf '%s\n' "${content}" > "${cf}"
  scanned=$((scanned + 1))
  found=0

  for entry in "${TIER1[@]}"; do
    label="${entry%%|*}"
    pat="${entry#*|}"
    while IFS= read -r lineno; do
      [[ -z "${lineno}" ]] && continue
      echo "[FAIL] ${path}: ${label} (line ${lineno})" >&2
      found=1
    done < <(grep -nE "${pat}" "${cf}" 2>/dev/null | cut -d: -f1 || true)
  done

  if [[ "${with_generic}" -eq 1 ]]; then
    if ! tier2_exempt "${path}"; then
      while IFS= read -r lineno; do
        [[ -z "${lineno}" ]] && continue
        line_text="$(sed -n "${lineno}p" "${cf}")"
        # Placeholder markers anywhere on the line make it a non-finding.
        if echo "${line_text}" | grep -qiE "${PLACEHOLDER_RE}"; then
          continue
        fi
        # A value that is a code expression (open paren/brace) is not a
        # pasted literal: `token = base64.b64encode(...)` computes its value.
        value="$(printf '%s\n' "${line_text}" \
          | sed -E "s/^[^=:]*[=:][[:space:]]*['\"]?//; s/['\"].*\$//; s/[[:space:]].*\$//")"
        case "${value}" in
          *'('*|*'{'*) continue ;;
        esac
        echo "[FAIL] ${path}: generic credential assignment (line ${lineno})" >&2
        found=1
      done < <(grep -niE "${TIER2_RE}" "${cf}" 2>/dev/null | cut -d: -f1 || true)
    fi
  fi

  total=$((total + found))
done

if [[ "${total}" -ne 0 ]]; then
  echo "" >&2
  echo "check_staged_secrets: ${total} file(s) with real-looking secrets." >&2
  echo "  Move real values out of tracked files (.env is gitignored; keys go" >&2
  echo "  in the system keyring via bin/camelot_keys.py), keep only" >&2
  echo "  placeholders in source, then re-stage." >&2
  exit 1
fi

echo "check_staged_secrets: scanned ${scanned} ${mode} file(s) — no secrets found"
exit 0
