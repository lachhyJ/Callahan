#!/usr/bin/env bash
# Build the watch app for the FR965 simulator against the local backend, with the
# sim test patch (no phone ping, no "phone silent"), then optionally run it.
# Usage: watch.sh build | watch.sh run | watch.sh test
# run = build, then start the simulator. test = build the unit tests and run them
# in the simulator, which needs no clicking.
source "$(dirname "$0")/lib.sh"
[ -f "$SIM_DIR/devtoken" ] || die "run up.sh first (it mints the dev token)"
W="$ROOT/watch-app"; TOK="$W/source/GeneratedAuthToken.mc"
CIQ="$HOME/Library/Application Support/Garmin/ConnectIQ"; SDK="$(cat "$CIQ/current-sdk.cfg")"
cp "$TOK" "$SIM_DIR/GeneratedAuthToken.mc.orig" 2>/dev/null || cp "$PRIMARY/watch-app/source/GeneratedAuthToken.mc" "$SIM_DIR/GeneratedAuthToken.mc.orig"
cleanup() { git -C "$ROOT" apply -R "$ROOT/scripts/sim-env/watch-sim.patch" 2>/dev/null || true
            cp "$SIM_DIR/GeneratedAuthToken.mc.orig" "$TOK"; }
trap cleanup EXIT
CALLAHAN_TOKEN="$(cat "$SIM_DIR/devtoken")" CALLAHAN_BASE_URL="http://localhost:8080" CALLAHAN_WATCH_BUILD="sim-test" \
  python3 "$ROOT/scripts/garmin-watch-token/_bake_token.py" "$TOK"
git -C "$ROOT" apply "$ROOT/scripts/sim-env/watch-sim.patch"
OUT="bin/Callahan.prg"; FLAG=""
[ "${1:-}" = "test" ] && { OUT="bin/CallahanTest.prg"; FLAG="--unit-test"; }
( cd "$W" && "$SDK/bin/monkeyc" $FLAG -d fr965 -f monkey.jungle -o "$OUT" -y "$CIQ/keys/developer_key.der" 2>&1 | grep -v WARNING | tail -3 )
if [ "${1:-build}" = "test" ]; then
  if ! pgrep -f "ConnectIQ.app/Contents/MacOS/simulator" > /dev/null; then
    nohup "$SDK/bin/connectiq" > "$SIM_DIR/ciq.log" 2>&1 < /dev/null & echo $! >> "$SIM_DIR/watch-pids"; sleep 8
  fi
  cd "$W"; "$SDK/bin/monkeydo" "$OUT" fr965 -t
fi
if [ "${1:-build}" = "run" ]; then
  pkill -f monkeydo 2>/dev/null || true; pkill -f ConnectIQ.app 2>/dev/null || true; sleep 2
  nohup "$SDK/bin/connectiq" > "$SIM_DIR/ciq.log" 2>&1 < /dev/null & echo $! > "$SIM_DIR/watch-pids"; sleep 8
  cd "$W"; nohup "$SDK/bin/monkeydo" bin/Callahan.prg fr965 > "$SIM_DIR/monkeydo.log" 2>&1 < /dev/null &
  echo $! >> "$SIM_DIR/watch-pids"
  echo "simulator started. In its window: UP until 'Gym', START. If it says NO PHONE: Settings > Use Device HTTPS Requirements (toggle once)."
fi
