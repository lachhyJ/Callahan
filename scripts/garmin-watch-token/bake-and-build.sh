#!/usr/bin/env bash
# Mints a fresh 30-day Callahan auth token, bakes it directly into the
# watch app's build as a compiled constant, and rebuilds the .PRG.
#
# Why baked in rather than pasted at runtime: the Garmin watch app's
# settings aren't reachable for a sideloaded app — Garmin Connect Mobile only
# offers them for Connect IQ Store installs, and Garmin Express — which would
# normally be the fallback settings editor — doesn't support Apple Silicon Macs.
#
# Why a compiled constant (GeneratedAuthToken.mc) and not a Property
# default: Connect IQ properties persist across app updates by design —
# confirmed on both the simulator and the real watch — so a new default
# value never takes effect for an app id that's already installed once.
# A plain compiled-in constant has no such persistence; every rebuild
# fully replaces it. Re-run this monthly, then copy the rebuilt .PRG onto
# the watch via OpenMTP (GARMIN/Apps), replacing the old one. See
# README.md.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
APP_DIR="../../watch-app"
SDK_ROOT="$HOME/Library/Application Support/Garmin/ConnectIQ"
DEV_KEY="$SDK_ROOT/keys/developer_key.der"

if [ ! -f "$SDK_ROOT/current-sdk.cfg" ]; then
  echo "No Connect IQ SDK found at $SDK_ROOT. Is the SDK Manager set up?" >&2
  exit 1
fi
SDK_DIR=$(cat "$SDK_ROOT/current-sdk.cfg")

# The one place the server URL is set: _fetch-token.sh logs in against it
# and _bake_token.py compiles it into the watch build. Override to point a
# build at a local backend.
export CALLAHAN_BASE_URL="${CALLAHAN_BASE_URL:-https://callahan.ljlab.online}"

# Stamped into the watch app so you can tell which build is installed: the last
# commit that touched watch-app/ ("+" if it has uncommitted changes) and the
# build date. The web app compares the commit with the one it was deployed with.
watch_commit=$(git log -1 --abbrev=7 --format=%h -- "$APP_DIR")
if [ -n "$(git status --porcelain -- "$APP_DIR")" ]; then watch_commit="$watch_commit+"; fi
export CALLAHAN_WATCH_BUILD
CALLAHAN_WATCH_BUILD="$watch_commit $(LC_ALL=C date '+%-d %b')"

# Everything written from here on holds the token, so only its owner may read it.
umask 077

export CALLAHAN_TOKEN
CALLAHAN_TOKEN=$(bash _fetch-token.sh)

python3 _bake_token.py "$APP_DIR/source/GeneratedAuthToken.mc"

unset CALLAHAN_TOKEN

echo "Token and base URL baked into GeneratedAuthToken.mc. Rebuilding..."
(
  cd "$APP_DIR"
  mkdir -p bin
  # The compiler overwrites what an earlier build left, which keeps its old mode.
  chmod -R go-rwx bin
  "$SDK_DIR/bin/monkeyc" -d fr965 -f monkey.jungle -o bin/Callahan.prg -y "$DEV_KEY" -r
)

# One place for what goes onto the watch.
OUT_DIR="$HOME/Desktop/Copy to watch"
mkdir -p "$OUT_DIR"
# Not cp, which would keep the mode of the copy already there.
install -m 600 "$APP_DIR/bin/Callahan.prg" "$OUT_DIR/"
# Left over from builds before the data field was retired.
rm -f "$OUT_DIR/CallahanDataField.prg"

echo ""
echo "Build ready in: $OUT_DIR (watch app $CALLAHAN_WATCH_BUILD)"
echo "Next: open OpenMTP, connect the watch, and copy Callahan.prg into"
echo "GARMIN/Apps on the watch, replacing the existing one."
