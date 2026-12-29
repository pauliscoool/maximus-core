#!/usr/bin/env bash
# Deprecated wrapper — use build-server-installer.sh (Setup.exe).
exec "$(cd "$(dirname "$0")" && pwd)/build-server-installer.sh"
