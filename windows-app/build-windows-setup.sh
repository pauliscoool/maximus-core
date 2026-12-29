#!/usr/bin/env bash
# Build Maximus Client Windows Setup.exe (real NSIS installer).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
ASSISTANT="$(cd "$ROOT/.." && pwd)"
export PATH="${HOME}/.nvm/versions/node/v25.9.0/bin:${PATH}"
export CSC_IDENTITY_AUTO_DISCOVERY=false
export ELECTRON_BUILDER_NSIS_DIR="${ELECTRON_BUILDER_NSIS_DIR:-${HOME}/tools/electron-builder-nsis}"
export NSISDIR="${NSISDIR:-$ELECTRON_BUILDER_NSIS_DIR}"
MAKENSIS="${MAKENSIS:-${HOME}/tools/electron-builder-nsis/linux/makensis}"

VERSION="$(node -p "require('${ROOT}/package.json').version")"
RELEASES="${HOME}/Downloads/Maximus PUBLIC/Client/Windows/v${VERSION}"
LATEST="${HOME}/Downloads/Maximus PUBLIC/Client/Windows/latest"

# Drop stale unpacked artifacts before scrub/pack
rm -rf "${ROOT}/dist" "${ROOT}/.release-stage"

# Scrub ship files only (not build scripts / tools paths)
STAGE="${ROOT}/.release-stage"
mkdir -p "$STAGE"
cp -a "$ROOT/main.js" "$ROOT/preload.js" "$ROOT/first-run.html" "$ROOT/toolbar.html" \
  "$ROOT/manage-systems.html" "$ROOT/config.example.json" "$ROOT/VERSION.txt" "$STAGE/" 2>/dev/null || true
cp -a "$ROOT/assets" "$STAGE/assets" 2>/dev/null || true
bash "${ASSISTANT}/scripts/release-scrub.sh" --fix "$STAGE"
bash "${ASSISTANT}/scripts/release-scrub.sh" "$STAGE"
# Copy scrubbed ship files back
cp -a "$STAGE/main.js" "$STAGE/preload.js" "$STAGE/first-run.html" "$STAGE/toolbar.html" \
  "$STAGE/manage-systems.html" "$STAGE/config.example.json" "$ROOT/" 2>/dev/null || true

echo "==> electron-builder --win dir"
(
  cd "$ROOT"
  if [[ ! -d node_modules ]]; then npm install; fi
  npx electron-builder --win dir --x64 --publish never
)

UNPACKED="${ROOT}/dist/win-unpacked"
if [[ ! -f "$UNPACKED/Maximus Core.exe" && ! -f "$UNPACKED/Maximus Dev Dashboard.exe" ]]; then
  echo "ERROR: unpacked exe missing (expected Maximus Core.exe)" >&2
  exit 1
fi

# Ensure installer wizard + shortcut icon
cp -f "$ROOT/assets/icon.ico" "$ROOT/packaging/icon.ico"
cp -f "$ROOT/assets/icon.ico" "$UNPACKED/icon.ico"

echo "==> NSIS Setup.exe via makensis"
mkdir -p "$RELEASES" "$LATEST"
OUT_EXE="${RELEASES}/Maximus-Core-Setup-${VERSION}.exe"
SRC_NSIS="${UNPACKED//\\//}"
"$MAKENSIS" \
  -DAPP_VERSION="${VERSION}" \
  -DSOURCE_DIR="${SRC_NSIS}" \
  -DOUT_FILE="${OUT_EXE}" \
  "$ROOT/packaging/Maximus-Client-Setup.nsi"

cp -f "$OUT_EXE" "${LATEST}/Maximus-Core-Setup.exe"
cp -f "$OUT_EXE" "${HOME}/Downloads/Maximus PUBLIC/Client/Maximus-Core-Setup.exe"
# Compat copies under the pre-rebrand filename so old links / tips keep working.
cp -f "$OUT_EXE" "${LATEST}/Maximus-Client-Setup.exe"
cp -f "$OUT_EXE" "${HOME}/Downloads/Maximus PUBLIC/Client/Maximus-Client-Setup.exe"
rm -rf "$STAGE"

echo "==> Done"
ls -lh "$OUT_EXE" "${LATEST}/Maximus-Core-Setup.exe"
file "$OUT_EXE"
