#!/usr/bin/env bash
# Build the iOS app for the simulator, pointed at the local Vite server, with the
# debug-breather hook, then install and launch it. Worktrees only: the primary
# checkout builds the real phone app and must never get a localhost server.url.
# Usage: ios.sh [simulator UDID or name; default: the booted one]
source "$(dirname "$0")/lib.sh"
is_worktree || die "run from a worktree, not the primary checkout (it builds the real app)"
APP="$ROOT/frontend/ios/App/App"
# Gitignored files a fresh worktree lacks, copied from the primary checkout.
for f in public config.xml capacitor.config.json; do
  [ -e "$APP/$f" ] || cp -R "$PRIMARY/frontend/ios/App/App/$f" "$APP/$f"
done
python3 - "$APP/capacitor.config.json" <<'PY'
import json,sys
p=sys.argv[1]; c=json.load(open(p))
c["server"]={"url":"http://localhost:5173","cleartext":True}
json.dump(c,open(p,"w"),indent=1)
PY
DEV="${1:-booted}"
git -C "$ROOT" apply "$ROOT/scripts/sim-env/ios-debug-hook.patch"
trap 'git -C "$ROOT" apply -R "$ROOT/scripts/sim-env/ios-debug-hook.patch"' EXIT
( cd "$ROOT/frontend/ios/App" && xcodebuild -project App.xcodeproj -scheme App -configuration Debug \
  -destination "platform=iOS Simulator,id=$(xcrun simctl list devices booted -j | python3 -c 'import sys,json;d=[x for v in json.load(sys.stdin)["devices"].values() for x in v];print(d[0]["udid"])')" \
  -derivedDataPath "$SIM_DIR/dd" build 2>&1 | grep -E "error:|BUILD (SUCCEEDED|FAILED)" )
xcrun simctl install "$DEV" "$SIM_DIR/dd/Build/Products/Debug-iphonesimulator/App.app"
xcrun simctl launch "$DEV" online.ljlab.callahan
echo "installed. Log in as simtest (password: $SIM_DIR/password). Hook: xcrun simctl openurl booted 'callahan://debug-breather?ex=<exercise>&set=1&of=3'"
