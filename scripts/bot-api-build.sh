#!/usr/bin/env bash
# Builds the local Telegram Bot API server (github.com/tdlib/telegram-bot-api) into data/bot-api-bin/.
# `npm start -- --local` runs it when the binary is missing or no longer starts. Takes 10–20 minutes.
# OpenSSL is linked statically, so a `brew upgrade openssl` does not break the built server.
set -euo pipefail

COMMIT=5df614c91dab8662cfbb24a501ec89949fdcfebb # pinned: rebuild by changing it
ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN="$ROOT/data/bot-api-bin"
SRC=$(mktemp -d) # the sources (~400 MB) go once the binary is built
trap 'rm -rf "$SRC"' EXIT

for tool in cmake gperf; do
  command -v "$tool" >/dev/null || brew install "$tool"
done
brew list openssl@3 >/dev/null 2>&1 || brew install openssl@3

git clone --quiet https://github.com/tdlib/telegram-bot-api.git "$SRC"
git -C "$SRC" checkout --quiet "$COMMIT"
git -C "$SRC" submodule update --init --recursive --quiet

cmake -S "$SRC" -B "$SRC/build" -DCMAKE_BUILD_TYPE=Release \
  -DOPENSSL_ROOT_DIR="$(brew --prefix openssl@3)" -DOPENSSL_USE_STATIC_LIBS=TRUE \
  -DCMAKE_INSTALL_PREFIX="$BIN"
cmake --build "$SRC/build" --target install -j "$(sysctl -n hw.ncpu)"
mv -f "$BIN/bin/telegram-bot-api" "$BIN/telegram-bot-api"
rmdir "$BIN/bin"
"$BIN/telegram-bot-api" --version
