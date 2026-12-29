#!/usr/bin/env bash
# Tests and builds maximus-stats for every system into native/bin/. Needs only Docker.
# macOS has no build: the dashboard uses its slower built-in reader there.
set -euo pipefail
cd "$(dirname "$0")"
docker build -q -t maximus-stats-build - < Dockerfile >/dev/null
docker run --rm --cpus 4 --memory 3g -v "$PWD":/src -v maximus-stats-cache:/usr/local/cargo/registry -v maximus-stats-target:/build/target -e OWNER="$(id -u):$(id -g)" maximus-stats-build sh -euc '
  cp -r /src/. /build/ && cd /build
  export RUSTFLAGS="--remap-path-prefix /usr/local/cargo=cargo --remap-path-prefix /build=maximus-stats" CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld
  cargo test -q
  for t in x86_64-unknown-linux-musl:linux-x64 aarch64-unknown-linux-musl:linux-arm64 x86_64-pc-windows-gnu:win32-x64; do
    cargo build -q --release --target "${t%%:*}"
    mkdir -p "out/${t##*:}"
    cp "target/${t%%:*}/release/"maximus-stats "out/${t##*:}/" 2>/dev/null || cp "target/${t%%:*}/release/maximus-stats.exe" "out/${t##*:}/"
  done
  cp Cargo.lock /src/ && mkdir -p /src/out && cp -r out/. /src/out/ && chown -R "$OWNER" /src/Cargo.lock /src/out
'
mkdir -p ../bin && cp -rf out/. ../bin/ && find out -delete
ls -l ../bin/*/
