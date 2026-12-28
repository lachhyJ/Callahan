#!/bin/bash
# Start a checkout's backend on :8099 with the e2e anchor clock, wait, seed.
# Seeding wipes the database it is pointed at, so this always uses a new
# throwaway one outside the checkout, never backend/App_Data. That also makes
# two dumps comparable: the catalog is exactly what the migrations create.
# Usage: devbackend.sh <checkout>    (devbackend.sh stop: stop the last one)
set -uo pipefail
OUT=${AUDIT_TMP:-${TMPDIR:-/tmp}/callahan-audit}; mkdir -p "$OUT"
PORT=8099
DB="$OUT/devbackend.db"
die() { echo "devbackend: $*" >&2; exit 1; }

# Only ever stop the server an earlier run of this script started.
if [ -f "$OUT/backend.pid" ]; then
  old=$(cat "$OUT/backend.pid")
  case "$(ps -o command= -p "$old" 2>/dev/null)" in *Callahan.Api*) kill "$old"; sleep 1;; esac
  rm -f "$OUT/backend.pid"
fi
[ "${1:-}" = stop ] && exit 0

W=$(cd "${1:?checkout path}" && pwd) || exit 1
# Another server here would answer the login below and then have its data wiped.
lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1 && die "port $PORT is already in use; stop that server first"
ANCHOR=$(grep -oE "ANCHOR = '[^']+'" "$W/frontend/e2e/anchor.js" | cut -d"'" -f2)
[ -n "$ANCHOR" ] || die "no ANCHOR in $W/frontend/e2e/anchor.js"

rm -f "$DB" "$DB-shm" "$DB-wal"
dotnet build "$W/backend" --nologo > "$OUT/backend-build.log" 2>&1 || die "build failed, see $OUT/backend-build.log"
cd "$W/backend" || exit 1
# The built dll, not `dotnet run`, so the pid kept is the server's own.
dll=$(ls -t bin/Debug/net*/Callahan.Api.dll | head -1)
ASPNETCORE_ENVIRONMENT=Development ConnectionStrings__Default="Data Source=$DB" \
  Auth__AllowDevLogin=true Auth__Username=audit \
  Auth__JwtSecret=audit-only-not-a-real-secret-long-enough-for-hs256 \
  ASPNETCORE_URLS=http://localhost:$PORT Cors__AllowedOrigins__0=http://localhost:5183 \
  Dev__FixedNow="$ANCHOR" ProgramDoc__MarkdownPath="$W/frontend/e2e/fixtures/program.md" \
  nohup dotnet "$dll" > "$OUT/backend.log" 2>&1 &
pid=$!
echo $pid > "$OUT/backend.pid"

up=
for _ in $(seq 1 60); do
  kill -0 $pid 2>/dev/null || die "the backend stopped, see $OUT/backend.log"
  [ "$(curl -s -o /dev/null -w '%{http_code}' -X POST http://localhost:$PORT/api/auth/dev-login)" = 200 ] && { up=1; break; }
  sleep 1
done
[ -n "$up" ] || die "no dev-login after 60 s, see $OUT/backend.log"
[ -s "$DB" ] || die "the backend is not using $DB; not seeding"
curl -sf -X POST http://localhost:$PORT/api/dev/seed || die "seed failed, see $OUT/backend.log"
echo
