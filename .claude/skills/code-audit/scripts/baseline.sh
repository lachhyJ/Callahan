#!/bin/bash
# Every gate, one line each; exits 1 if any failed. Full output is in the logs
# folder named at the end. Usage: baseline.sh <checkout> [e2e] [watch] [ios]
set -uo pipefail
W=$(cd "${1:?checkout path}" && pwd) || exit 1; shift
OUT=${AUDIT_TMP:-${TMPDIR:-/tmp}/callahan-audit}; mkdir -p "$OUT"
failed=0

# gate <name> <dir> <command>...: runs it into <name>.log and notes a failure.
gate() {
  local name=$1 dir=$2; shift 2
  log="$OUT/$name.log"; state=ok
  if ! (cd "$dir" && "$@") > "$log" 2>&1; then state=FAILED; failed=1; fi
}
report() { echo "$1: $state${2:+, $2}"; }
count() { grep -E "$1" "$log" | sort -u | wc -l | tr -d ' '; }

# --no-incremental: an up-to-date project isn't recompiled, so it reports no warnings.
gate backend-build "$W" dotnet build backend --no-incremental
report "backend build" "$(count ' error ') errors, $(count 'warning CS') warnings"
gate backend-tests "$W" dotnet test tests/Callahan.Api.Tests/Callahan.Api.Tests.csproj --nologo
report "backend tests" "$(grep -oE 'Failed: +[0-9]+.*Total: +[0-9]+' "$log" | tail -1 | tr -s ' ')"
gate frontend-build "$W/frontend" npm run build
report "frontend build" "$(grep -oE 'built in [0-9.]+m?s|error.*' "$log" | head -1)"
gate frontend-tests "$W/frontend" npm test
report "frontend tests" "$(grep -E '^ +Tests' "$log" | tr -s ' ')"
gate oxlint "$W/frontend" npx oxlint
report "oxlint" "$(count '(warning|error) [a-z-]+\(') findings"

watch_build() {
  local sr="$HOME/Library/Application Support/Garmin/ConnectIQ" sd
  sd=$(cat "$sr/current-sdk.cfg") || return 1
  [ -f source/GeneratedAuthToken.mc ] || cp source/GeneratedAuthToken.mc.example source/GeneratedAuthToken.mc || return 1
  # The flags bake-and-build.sh uses. Type-check level 3 reports errors the real build doesn't.
  "$sd/bin/monkeyc" -d fr965 -f monkey.jungle -o "$OUT/c.prg" -y "$sr/keys/developer_key.der" -r
}
ios_build() {
  npx cap copy ios && cd ios/App &&
    xcodebuild -project App.xcodeproj -scheme App -destination 'generic/platform=iOS Simulator' \
      -derivedDataPath "$OUT/iosdd" CODE_SIGNING_ALLOWED=NO build
}

for a in "$@"; do
  case $a in
    e2e)
      pkill -f "$W/backend" 2>/dev/null   # a stale server gets reused otherwise
      gate e2e "$W/frontend" npx playwright test --reporter=line
      report e2e "$(grep -E '^ +[0-9]+ (passed|failed)' "$log" | tr -s ' ' | tr '\n' ' ')";;
    watch)
      gate watch "$W/watch-app" watch_build
      report watch "$(grep -v 'launcher icon' "$log" | tail -2 | tr '\n' ' ')";;
    ios)
      gate ios "$W/frontend" ios_build
      report ios "$(count 'warning:') warnings, $(count 'error:') errors";;
    *) echo "unknown gate: $a"; failed=1;;
  esac
done
echo "logs: $OUT"
exit $failed
