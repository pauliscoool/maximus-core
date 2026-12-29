#!/usr/bin/env bash
# DEPRECATED for customer deliverables.
# Use: bash ~/assistant/windows-server/build-server-setup.sh  → real NSIS Setup.exe
# This script remains only to stage .payload (portable Node + win32 node_modules).
# Build Maximus Core Server Windows payload (+ legacy zip/portable — not for users)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
ASSISTANT="$(cd "$ROOT/.." && pwd)"
DOWNLOADS="${HOME}/Downloads"
PAYLOAD="${ROOT}/.payload"
CACHE="${ROOT}/.cache"
TRAY_APP="${ROOT}/tray-app"
NODE_VER="22.17.0"
NODE_ZIP="node-v${NODE_VER}-win-x64.zip"
NODE_URL="https://nodejs.org/dist/v${NODE_VER}/${NODE_ZIP}"
# Node 22 ABI = 127
BSQL_VER="12.10.0"
BSQL_ABI="127"
BSQL_URL="https://github.com/WiseLibs/better-sqlite3/releases/download/v${BSQL_VER}/better-sqlite3-v${BSQL_VER}-node-v${BSQL_ABI}-win32-x64.tar.gz"

mkdir -p "$CACHE" "$DOWNLOADS" "$PAYLOAD"

echo "==> Fetching portable Node ${NODE_VER} win-x64"
if [[ ! -f "$CACHE/$NODE_ZIP" ]]; then
  curl -L --fail -o "$CACHE/$NODE_ZIP" "$NODE_URL"
fi
rm -rf "$CACHE/node-extract" "$PAYLOAD/node"
mkdir -p "$CACHE/node-extract"
python3 - <<PY
import zipfile
src = r"""${CACHE}/${NODE_ZIP}"""
dst = r"""${CACHE}/node-extract"""
with zipfile.ZipFile(src) as z:
    z.extractall(dst)
print("extracted node")
PY
NODE_DIR="$(find "$CACHE/node-extract" -maxdepth 1 -type d -name 'node-v*-win-x64' | head -n 1)"
if [[ -z "$NODE_DIR" ]]; then
  echo "ERROR: node win-x64 folder not found after extract"
  exit 1
fi
cp -a "$NODE_DIR" "$PAYLOAD/node"

echo "==> Staging app + win32 dependencies"
rm -rf "$PAYLOAD/app"
mkdir -p "$PAYLOAD/app"
rsync -a \
  --exclude 'node_modules' --exclude '*.bak*' \
  --exclude 'windows-app' \
  --exclude 'windows-server' \
  --exclude '.env' \
  --exclude '*.db' \
  --exclude '*.db-shm' \
  --exclude '*.db-wal' \
  --exclude 'assistant.log' \
  --exclude 'dashboard-check.log' \
  --exclude '.install-stage' \
  --exclude 'dist' \
  --exclude '.cache' \
  --exclude 'desktop-updates' \
  "$ASSISTANT/package.json" \
  "$ASSISTANT/package-lock.json" \
  "$PAYLOAD/app/"

rsync -a --exclude 'node_modules' --exclude '*.bak*' "$ASSISTANT/server/" "$PAYLOAD/app/server/"
rsync -a --exclude 'node_modules' --exclude '*.bak*' "$ASSISTANT/client/" "$PAYLOAD/app/client/"
if [[ -f "$ASSISTANT/.env.example" ]]; then
  cp -f "$ASSISTANT/.env.example" "$PAYLOAD/app/.env.example"
fi
cp -f "$ROOT/packaging/env.template" "$PAYLOAD/env.template"

(
  cd "$PAYLOAD/app"
  # Prefer win32 optional/prebuilds where npm can resolve them
  npm install --omit=dev --os=win32 --cpu=x64
)

echo "==> Patching better-sqlite3 with official win32 Node ${BSQL_ABI} binary"
BSQL_TGZ="$CACHE/better-sqlite3-v${BSQL_VER}-node-v${BSQL_ABI}-win32-x64.tar.gz"
if [[ ! -f "$BSQL_TGZ" ]]; then
  curl -L --fail -o "$BSQL_TGZ" "$BSQL_URL"
fi
BSQL_DIR="$PAYLOAD/app/node_modules/better-sqlite3"
test -d "$BSQL_DIR"
rm -rf "$BSQL_DIR/build"
mkdir -p "$CACHE/bsql-extract"
rm -rf "$CACHE/bsql-extract"/*
tar -xzf "$BSQL_TGZ" -C "$CACHE/bsql-extract"
mkdir -p "$BSQL_DIR/build/Release"
cp -f "$CACHE/bsql-extract/build/Release/better_sqlite3.node" "$BSQL_DIR/build/Release/better_sqlite3.node"
file "$BSQL_DIR/build/Release/better_sqlite3.node" | grep -qi 'PE32' || {
  echo "ERROR: better-sqlite3 binary is not a Windows PE file"
  file "$BSQL_DIR/build/Release/better_sqlite3.node"
  exit 1
}

# Sanity: bcrypt / node-pty should already have win32 prebuilds
test -f "$PAYLOAD/app/node_modules/bcrypt/prebuilds/win32-x64/bcrypt.node"
test -d "$PAYLOAD/app/node_modules/node-pty/prebuilds/win32-x64"

echo "==> Building Windows Setup.exe (NSIS) + zip"
export CSC_IDENTITY_AUTO_DISCOVERY=false
export WIN_CSC_LINK=""
(
  cd "$TRAY_APP"
  if [[ ! -d node_modules ]]; then
    npm install
  fi
  rm -rf dist
  npm run pack:win
)

SETUP="$(find "$TRAY_APP/dist" -maxdepth 1 -type f -name 'Maximus-Core-Server-Setup-*.exe' | head -n 1)"
ZIP_ART="$(find "$TRAY_APP/dist" -maxdepth 1 -type f -name 'Maximus-Core-Server-*-x64.zip' | head -n 1)"
if [[ -z "$SETUP" ]]; then
  # Fallback: portable artifact name without Setup-
  SETUP="$(find "$TRAY_APP/dist" -maxdepth 1 -type f -name 'Maximus-Core-Server-*.exe' ! -name '*Setup*' | head -n 1)"
fi
if [[ -z "$SETUP" ]]; then
  echo "ERROR: Setup.exe missing"
  ls -la "$TRAY_APP/dist" || true
  exit 1
fi

# Reject tiny incomplete stubs (< 10MB)
SETUP_SIZE=$(stat -c%s "$SETUP")
if [[ "$SETUP_SIZE" -lt 10000000 ]]; then
  echo "ERROR: Setup.exe looks incomplete (${SETUP_SIZE} bytes)"
  exit 1
fi

OUT_EXE="${DOWNLOADS}/Maximus-Core-Server-Setup.exe"
OUT_ZIP="${DOWNLOADS}/maximus SERVER install.zip"
cp -f "$SETUP" "$OUT_EXE"
if [[ -n "$ZIP_ART" ]]; then
  cp -f "$ZIP_ART" "$OUT_ZIP"
fi

# Short instructions next to the EXE
cat > "${DOWNLOADS}/Maximus Server Install - READ ME.txt" <<'EOF'
Maximus Core SERVER — Windows (a Maximus Dev product)
=============================================

This is the backend for a Windows PC (separate from the CLIENT app).

Install
-------
1. Double-click:  Maximus-Core-Server-Setup.exe
2. Click through the normal Windows installer
3. Open "Maximus Core Server" from Desktop / Start
4. Fill the first-time setup form (port / keys) → Save & start

No PowerShell. Dependencies are already inside the installer.

If status stays Stopped
-----------------------
Use the Logs button in the tray window — crash details are written there.

Add this PC in the CLIENT
-------------------------
http://127.0.0.1:47821  (same machine)
http://<this-pc-tailscale-ip>:47821

Mobile (Android phone)
----------------------
That is NOT this EXE. On your phone (Tailscale on):
  https://<this-pc-tailscale-hostname>:8443/install-android.html
Tap Install Maximus → home-screen icon.
EOF

echo "==> Done"
ls -lh "$OUT_EXE" "$OUT_ZIP" 2>/dev/null || ls -lh "$OUT_EXE"
ls -lh "$TRAY_APP/dist" | head -20
