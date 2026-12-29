#!/usr/bin/env bash
# Publish Maximus Client update → update files on disk + push to connected apps.
# Usage:
#   bash scripts/publish-client-update.sh
#   bash scripts/publish-client-update.sh --bump patch --notes "Fix dropdown"
#   bash scripts/publish-client-update.sh --skip-build --notes "Re-publish existing build"
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="${ROOT}/windows-app"
UPDATES="${ROOT}/desktop-updates"
export PATH="${HOME}/.nvm/versions/node/v25.9.0/bin:${PATH}"
cd "$ROOT"

BUMP="patch"
NOTES=""
SKIP_BUILD=0
CHANNEL="stable"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --bump) BUMP="${2:-patch}"; shift 2 ;;
    --notes) NOTES="${2:-}"; shift 2 ;;
    --skip-build) SKIP_BUILD=1; shift ;;
    --channel) CHANNEL="${2:-stable}"; shift 2 ;;
    -h|--help)
      echo "Usage: $0 [--bump patch|minor|major|none] [--notes TEXT] [--skip-build] [--channel stable]"
      exit 0
      ;;
    *) echo "Unknown arg: $1" >&2; exit 1 ;;
  esac
done

if [[ "$SKIP_BUILD" -eq 1 && "$BUMP" != "none" ]]; then
  echo "ERROR: --skip-build requires --bump none (refusing to publish a new version over an old binary)." >&2
  exit 1
fi

bump_version() {
  node -e '
    const fs = require("fs");
    const p = process.argv[1];
    const kind = process.argv[2];
    const pkg = JSON.parse(fs.readFileSync(p, "utf8"));
    if (kind === "none") { console.log(pkg.version); process.exit(0); }
    const parts = String(pkg.version).split(".").map(n => parseInt(n,10)||0);
    while (parts.length < 3) parts.push(0);
    if (kind === "major") { parts[0]++; parts[1]=0; parts[2]=0; }
    else if (kind === "minor") { parts[1]++; parts[2]=0; }
    else { parts[2]++; }
    pkg.version = parts.join(".");
    fs.writeFileSync(p, JSON.stringify(pkg, null, 2) + "\n");
    console.log(pkg.version);
  ' "${APP}/package.json" "$BUMP"
}

VERSION="$(bump_version)"
echo "==> Client version ${VERSION}"

{
  echo "Maximus Core CLIENT — v${VERSION}"
  echo "====================================="
  echo ""
  echo "${NOTES:-Release ${VERSION}}"
  echo "- Rebuild date: $(date -I)"
} > "${APP}/VERSION.txt"

if [[ "$SKIP_BUILD" -eq 0 ]]; then
  echo "==> Building Setup.exe + unpacked app"
  bash "${APP}/build-windows-setup.sh"
else
  echo "==> Skipping build (using existing dist/win-unpacked)"
  if [[ ! -f "${APP}/dist/win-unpacked/Maximus Core.exe" && ! -f "${APP}/dist/win-unpacked/Maximus Dev Dashboard.exe" ]]; then
    echo "ERROR: unpacked exe missing (expected Maximus Core.exe)" >&2
    exit 1
  fi
fi

UNPACKED="${APP}/dist/win-unpacked"
STAGE="$(mktemp -d /tmp/maximus-client-publish-XXXXXX)"
PKG="${STAGE}/MaximusClientUpdate"
mkdir -p "${PKG}/MaximusDevDashboard" "${PKG}/assets"

echo "==> Staging update package"
# Stamp installer AppVersion from package.json before copying into the zip
PS1_SRC="${APP}/packaging/Install-MaximusDevDashboard.ps1"
PS1_STAMPED="${STAGE}/Install-MaximusDevDashboard.stamped.ps1"
sed -E "s/^\\\$AppVersion = '[^']*'/\$AppVersion = '${VERSION}'/" "$PS1_SRC" > "$PS1_STAMPED"
cp -a "${UNPACKED}/." "${PKG}/MaximusDevDashboard/"
cp -f "${APP}/assets/icon.ico" "${PKG}/MaximusDevDashboard/icon.ico" 2>/dev/null || true
cp -a "${APP}/assets/." "${PKG}/assets/"
cp -f "$PS1_STAMPED" "${PKG}/Install-MaximusDevDashboard.ps1"
cp -f "${APP}/packaging/Install Maximus Core.bat" "${PKG}/"
cp -f "${APP}/packaging/Uninstall Maximus Core.bat" "${PKG}/" 2>/dev/null || true
cp -f "${APP}/packaging/READ ME FIRST - CLIENT.txt" "${PKG}/" 2>/dev/null || true
cp -f "${APP}/config.example.json" "${PKG}/"
cp -f "${APP}/VERSION.txt" "${PKG}/"
mkdir -p "${PKG}/MaximusDevDashboard/resources"
cp -f "${APP}/VERSION.txt" "${PKG}/MaximusDevDashboard/resources/VERSION.txt" 2>/dev/null || true
cp -f "${APP}/config.example.json" "${PKG}/MaximusDevDashboard/resources/config.example.json" 2>/dev/null || true
cp -f "$PS1_STAMPED" "${PKG}/MaximusDevDashboard/resources/Install-MaximusDevDashboard.ps1" 2>/dev/null || true
# Also place installer at zip root for older clients that only look one level deep
cp -f "$PS1_STAMPED" "${STAGE}/Install-MaximusDevDashboard.ps1"
cp -f "${APP}/packaging/Install Maximus Core.bat" "${STAGE}/Install Maximus Core.bat"

ZIP="${UPDATES}/maximus-client-update.zip"
mkdir -p "${UPDATES}"
rm -f "${ZIP}"
(
  cd "${STAGE}"
  zip -qr "${ZIP}" MaximusClientUpdate Install-MaximusDevDashboard.ps1 "Install Maximus Core.bat"
)
rm -rf "${STAGE}"

SETUP_SRC="${HOME}/Downloads/Maximus PUBLIC/Client/Windows/latest/Maximus-Core-Setup.exe"
if [[ ! -f "$SETUP_SRC" ]]; then
  SETUP_SRC="${HOME}/Downloads/Maximus PUBLIC/Client/Maximus-Core-Setup.exe"
fi
if [[ ! -f "$SETUP_SRC" ]]; then
  SETUP_SRC="${HOME}/Downloads/Maximus PUBLIC/Client/Windows/latest/Maximus-Client-Setup.exe"
fi
if [[ ! -f "$SETUP_SRC" ]]; then
  SETUP_SRC="${HOME}/Downloads/Maximus PUBLIC/Client/Maximus-Client-Setup.exe"
fi

NOTES_FINAL="${NOTES:-v${VERSION}}"
NOTES_JSON=$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$NOTES_FINAL")

echo "==> Writing latest.json"
node --input-type=module <<EOF
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const VERSION = '${VERSION}';
const notes = ${NOTES_JSON};
const zip = '${ZIP}';
const setup = fs.existsSync('${SETUP_SRC}') ? '${SETUP_SRC}' : null;
const sha256 = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
const setupSha256 = setup
  ? crypto.createHash('sha256').update(fs.readFileSync(setup)).digest('hex')
  : null;
const publishedAt = new Date().toISOString();
const desktopDir = '${UPDATES}';
fs.mkdirSync(desktopDir, { recursive: true });
const desktopManifest = {
  version: VERSION,
  name: 'Maximus Core',
  notes,
  artifact: 'maximus-client-update.zip',
  sha256,
  setupSha256,
  publishedAt,
  channel: '${CHANNEL}',
  source: 'disk',
};
fs.writeFileSync(path.join(desktopDir, 'latest.json'), JSON.stringify(desktopManifest, null, 2) + '\n');

const pubDir = path.join(process.env.HOME || process.env.USERPROFILE || '/tmp', 'Downloads', 'Maximus PUBLIC', 'updates', 'client');
fs.mkdirSync(pubDir, { recursive: true });
if (setup) fs.copyFileSync(setup, path.join(pubDir, 'Maximus-Core-Setup.exe'));
if (setup) fs.copyFileSync(setup, path.join(pubDir, 'Maximus-Client-Setup.exe'));
const pubManifest = {
  product: 'maximus-client',
  channel: '${CHANNEL}',
  version: VERSION,
  publishedAt,
  setupUrl: '/maximus-updates/client/Maximus-Core-Setup.exe',
  sha256: setupSha256 || sha256,
  setupSha256,
  artifactSha256: sha256,
  notes,
  minVersion: '1.0.0',
  signature: null,
  signatureAlg: 'ed25519',
  publicKeyId: 'maximus-updates-1',
  source: 'disk',
};
fs.writeFileSync(path.join(pubDir, 'latest.json'), JSON.stringify(pubManifest, null, 2) + '\n');
console.log(JSON.stringify(desktopManifest, null, 2));
EOF

if [[ -f "$SETUP_SRC" ]]; then
  mkdir -p "${HOME}/Downloads/Maximus PUBLIC/Client" \
           "${HOME}/Downloads/Maximus PUBLIC/updates/client"
  # Public root keeps an unversioned "latest" pointer; versioned copy lives in Windows/vX.Y.Z/
  # New artifact names first; pre-rebrand filenames kept as compat copies (same bytes).
  cp -f "$SETUP_SRC" "${HOME}/Downloads/Maximus PUBLIC/Client/Maximus-Core-Setup.exe"
  cp -f "$SETUP_SRC" "${HOME}/Downloads/Maximus PUBLIC/updates/client/Maximus-Core-Setup.exe"
  cp -f "$SETUP_SRC" "${HOME}/Downloads/Maximus PUBLIC/Client/Maximus-Client-Setup.exe"
  cp -f "$SETUP_SRC" "${HOME}/Downloads/Maximus PUBLIC/updates/client/Maximus-Client-Setup.exe"
  # Prefer the already-versioned Public Windows/vX.Y.Z artifact when present
  VERSIONED_SRC="${HOME}/Downloads/Maximus PUBLIC/Client/Windows/v${VERSION}/Maximus-Core-Setup-${VERSION}.exe"
  if [[ ! -f "$VERSIONED_SRC" ]]; then
    VERSIONED_SRC="${HOME}/Downloads/Maximus PUBLIC/Client/Windows/v${VERSION}/Maximus-Client-Setup-${VERSION}.exe"
  fi
  :
fi

echo "==> Pushing to connected clients (localhost)"
curl -sS -X POST "http://127.0.0.1:47821/api/desktop-updates/push-now" \
  -H "Content-Type: application/json" \
  -d '{"reason":"publish"}' || echo "(push-now skipped — restart personal-assistant)"

echo ""
echo "==> Live manifests"
curl -sS "http://127.0.0.1:47821/desktop-updates/latest.json" || cat "${UPDATES}/latest.json"
echo ""
echo "Done. Client v${VERSION} published."
