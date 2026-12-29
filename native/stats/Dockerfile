FROM rust:1-alpine
RUN apk add -q --no-cache musl-dev mingw-w64-gcc && rustup -q target add x86_64-unknown-linux-musl aarch64-unknown-linux-musl x86_64-pc-windows-gnu
