#!/usr/bin/env bash
# Assert a staged release payload has no personal paths, tailnet addresses or keys.
# Usage:
#   release-scrub.sh <dir>          # assert only
#   release-scrub.sh --fix <dir>    # rewrite your home path and tailnet name to placeholders, then assert
# Your own extra patterns (names, IPs, passwords) go in scripts/release-scrub.local, one regex per line.
# That file is ignored by git: never commit it.
set -euo pipefail

FIX=0
if [[ "${1:-}" == "--fix" ]]; then FIX=1; shift; fi
ROOT="${1:-}"
if [[ -z "$ROOT" || ! -d "$ROOT" ]]; then
  echo "Usage: $0 [--fix] <directory-to-scan>"
  exit 2
fi

SKIP=(--exclude-dir=node_modules --exclude-dir=.git --exclude-dir=dist --exclude=release-scrub.local)
PATTERNS=(
  "${HOME}/"
  'tail[0-9a-f]{6}\.ts\.net'
  # Allowed: Tailscale's published range and the made-up address in test-private-access.mjs
  '\b(?!100\.64\.0\.0\b|100\.101\.102\.103\b)100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.[0-9]{1,3}\.[0-9]{1,3}\b'
  '\bsk-[A-Za-z0-9_-]{20,}'
  '\bghp_[A-Za-z0-9]{30,}'
  'BEGIN [A-Z ]*PRIVATE KEY'
)
LOCAL="$(dirname "$0")/release-scrub.local"
if [[ -f "$LOCAL" ]]; then
  while IFS= read -r line; do [[ -n "$line" ]] && PATTERNS+=("$line"); done < "$LOCAL"
fi

if [[ "$FIX" -eq 1 ]]; then
  { grep -rIlE "${SKIP[@]}" -e "${HOME}/|tail[0-9a-f]{6}\.ts\.net" "$ROOT" || true; } | while IFS= read -r f; do
    sed -i -E "s|${HOME}/|/home/USER/|g; s/tail[0-9a-f]{6}\.ts\.net/tailnet.ts.net/g" "$f"
  done
fi

FAIL=0
for pat in "${PATTERNS[@]}"; do
  rc=0
  hits=$(grep -rIlP "${SKIP[@]}" -e "$pat" "$ROOT") || rc=$?
  if [[ $rc -gt 1 ]]; then echo "FAIL scan error on a pattern"; FAIL=1; fi
  if [[ -n "$hits" ]]; then
    echo "FAIL private pattern found in:"
    echo "$hits" | sed 's/^/  /'
    FAIL=1
  fi
done

bad_files=$(find "$ROOT" \( -path '*/node_modules/*' -o -path '*/.git/*' \) -prune -o \
  \( -name '.env' -o -name '*.db' -o -name '*.db-wal' -o -name '*.db-shm' -o -name 'tokens.json' -o -path '*/.thumbcache/*' \) -print)
if [[ -n "$bad_files" ]]; then
  echo "FAIL forbidden secret/db files:"
  echo "$bad_files" | sed 's/^/  /'
  FAIL=1
fi

if [[ "$FAIL" -ne 0 ]]; then echo "==> Release scrub FAILED"; exit 1; fi
echo "==> Release scrub OK"
