#!/usr/bin/env bash
# Build Maximus Server Windows Setup.exe (real NSIS installer, not portable/zip).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
ASSISTANT="$(cd "$ROOT/.." && pwd)"
export PATH="${HOME}/.nvm/versions/node/v25.9.0/bin:${PATH}"
export CSC_IDENTITY_AUTO_DISCOVERY=false
export ELECTRON_BUILDER_NSIS_DIR="${ELECTRON_BUILDER_NSIS_DIR:-${HOME}/tools/electron-builder-nsis}"
export NSISDIR="${NSISDIR:-$ELECTRON_BUILDER_NSIS_DIR}"
MAKENSIS="${MAKENSIS:-${HOME}/tools/electron-builder-nsis/linux/makensis}"

PAYLOAD="${ROOT}/.payload"
TRAY_APP="${ROOT}/tray-app"
VERSION="$(node -p "require('${TRAY_APP}/package.json').version")"
RELEASES="${HOME}/Downloads/Maximus PUBLIC/Server/Windows/v${VERSION}"
LATEST="${HOME}/Downloads/Maximus PUBLIC/Server/Windows/latest"

echo "==> Refreshing win32 payload app sources"
if [[ ! -f "$PAYLOAD/node/node.exe" ]]; then
  echo "Staging full payload (node + win32 modules) via build-server-installer.sh…"
  bash "$ROOT/build-server-installer.sh" || true
fi
if [[ ! -f "$PAYLOAD/node/node.exe" ]]; then
  echo "ERROR: payload node missing — run build-server-installer.sh first"
  exit 1
fi

# Always refresh JS/HTML from source (keep win32 node_modules)
mkdir -p "$PAYLOAD/app"
rsync -a --exclude 'node_modules' --exclude '*.bak*' --exclude '*.db' --exclude '*.db-*' --exclude '.env' \
  "$ASSISTANT/server/" "$PAYLOAD/app/server/"
rsync -a --exclude 'node_modules' --exclude '*.bak*' \
  "$ASSISTANT/client/" "$PAYLOAD/app/client/"
cp -f "$ROOT/packaging/env.template" "$PAYLOAD/env.template"
# Drop home-only Android install page personal URLs from customer payload
rm -f "$PAYLOAD/app/client/install-android.html" || true

bash "${ASSISTANT}/scripts/release-scrub.sh" --fix "$PAYLOAD/app"
bash "${ASSISTANT}/scripts/release-scrub.sh" "$PAYLOAD/app"

echo "==> electron-builder --win dir (NSIS via local makensis afterward)"
(
  cd "$TRAY_APP"
  if [[ ! -d node_modules ]]; then npm install; fi
  rm -rf dist
  npx electron-builder --win dir --x64 --publish never
)

UNPACKED="${TRAY_APP}/dist/win-unpacked"
if [[ ! -f "$UNPACKED/Maximus Core Server.exe" && ! -f "$UNPACKED/Maximus Dev Dashboard Server.exe" ]]; then
  echo "ERROR: unpacked tray exe missing (expected Maximus Core Server.exe)" >&2
  exit 1
fi
test -f "$UNPACKED/resources/app/server/index.js"
test -f "$UNPACKED/resources/node/node.exe"

bash "${ASSISTANT}/scripts/release-scrub.sh" --fix "$UNPACKED/resources/app"
bash "${ASSISTANT}/scripts/release-scrub.sh" "$UNPACKED/resources/app"

echo "==> NSIS Setup.exe via makensis"
mkdir -p "$RELEASES" "$LATEST"
OUT_EXE="${RELEASES}/Maximus-Core-Server-Setup-${VERSION}.exe"
SRC_NSIS="${UNPACKED}"
# Ensure installer wizard icon is present beside the .nsi
cp -f "$ROOT/tray-app/assets/icon.ico" "$ROOT/packaging/icon.ico"
cp -f "$ROOT/tray-app/assets/icon.ico" "$UNPACKED/resources/assets/icon.ico" 2>/dev/null || mkdir -p "$UNPACKED/resources/assets" && cp -f "$ROOT/tray-app/assets/icon.ico" "$UNPACKED/resources/assets/icon.ico"
(
  cd "$ROOT/packaging"
  "$MAKENSIS" \
    -DAPP_VERSION="${VERSION}" \
    -DSOURCE_DIR="${SRC_NSIS}" \
    -DOUT_FILE="${OUT_EXE}" \
    Maximus-Server-Setup.nsi
)

cp -f "$OUT_EXE" "${LATEST}/Maximus-Core-Server-Setup.exe"
cp -f "$OUT_EXE" "${HOME}/Downloads/Maximus PUBLIC/Server/Maximus-Core-Server-Setup.exe"
# Compat copies under the pre-rebrand filename so old links / tips keep working.
cp -f "$OUT_EXE" "${LATEST}/Maximus-Server-Setup.exe"
cp -f "$OUT_EXE" "${HOME}/Downloads/Maximus PUBLIC/Server/Maximus-Server-Setup.exe"
  :

# Publish updates channel (served by home personal-assistant at /maximus-updates/)
UP_DIR="${HOME}/Downloads/Maximus PUBLIC/updates/server"
mkdir -p "$UP_DIR"
cp -f "$OUT_EXE" "${UP_DIR}/Maximus-Core-Server-Setup.exe"
cp -f "$OUT_EXE" "${UP_DIR}/Maximus-Server-Setup.exe"
SHA=$(sha256sum "$OUT_EXE" | awk '{print $1}')
V="$VERSION" SHA="$SHA" OUT="${UP_DIR}/latest.json" node -e '
const fs=require("fs");
const man={
  product:"maximus-server",
  channel:"stable",
  version: process.env.V,
  publishedAt: new Date().toISOString(),
  setupUrl: "http://127.0.0.1:47821/maximus-updates/server/Maximus-Core-Server-Setup.exe",
  setupUrlHint: "On Windows setup, set updates URL to http://YOUR_HOME_TAILSCALE:47821/maximus-updates/server/latest.json",
  sha256: process.env.SHA,
  notes: "Black/white tray UI, HQ icon, early firewall prompt, signup-first admin, 24h auto-update",
  minVersion: "1.0.0",
  signature: null,
  signatureAlg: "ed25519",
  publicKeyId: "maximus-updates-1"
};
fs.writeFileSync(process.env.OUT, JSON.stringify(man,null,2)+"\n");
console.log("wrote", process.env.OUT);
'

echo "==> Done"
ls -lh "$OUT_EXE" "${LATEST}/Maximus-Core-Server-Setup.exe" "${UP_DIR}/latest.json"
file "$OUT_EXE"
