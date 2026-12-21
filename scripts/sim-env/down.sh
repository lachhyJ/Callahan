#!/usr/bin/env bash
# Stops only what up.sh started (and the watch simulator if watch.sh run started it).
source "$(dirname "$0")/lib.sh"
for f in pids watch-pids; do
  [ -f "$SIM_DIR/$f" ] && while read -r pid; do
    # dotnet run / npx spawn children; kill the whole group of each.
    pkill -P "$pid" 2>/dev/null || true; kill "$pid" 2>/dev/null || true
  done < "$SIM_DIR/$f"
  rm -f "$SIM_DIR/$f"
done
[ -f "$SIM_DIR/ciq.log" ] && pkill -f "ConnectIQ.app/Contents/MacOS/simulator" 2>/dev/null || true  # the launcher script spawns it
for p in 8080 5173; do pid=$(lsof -tiTCP:$p -sTCP:LISTEN 2>/dev/null || true); [ -n "$pid" ] && kill $pid 2>/dev/null || true; done
echo down
