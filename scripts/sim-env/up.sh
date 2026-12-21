#!/usr/bin/env bash
# Local backend (:8080, dev DB, throwaway user) + Vite (:5173). Safe to re-run.
source "$(dirname "$0")/lib.sh"
for p in 8080 5173; do
  lsof -tiTCP:$p -sTCP:LISTEN >/dev/null 2>&1 && [ ! -f "$SIM_DIR/pids" ] && die "port $p already in use by something else"
done
[ -f "$SIM_DIR/pids" ] && { echo "already up (see $SIM_DIR/pids); run down.sh first to restart"; exit 0; }

# Credentials are generated once per checkout and reused, so the phone app's login survives restarts.
[ -f "$SIM_DIR/password" ] || { printf 'sim-%s' "$(openssl rand -hex 6)" > "$SIM_DIR/password"; chmod 600 "$SIM_DIR/password"; }
[ -f "$SIM_DIR/jwtsecret" ] || { openssl rand -hex 32 > "$SIM_DIR/jwtsecret"; chmod 600 "$SIM_DIR/jwtsecret"; }
HASH=$(htpasswd -bnBC 10 "" "$(cat "$SIM_DIR/password")" | tr -d ':\n' | sed 's/^\$2y/\$2a/')

# A worktree has no node_modules of its own.
[ -e "$ROOT/frontend/node_modules" ] || ln -s "$PRIMARY/frontend/node_modules" "$ROOT/frontend/node_modules"

cd "$ROOT/backend"; mkdir -p App_Data
ASPNETCORE_ENVIRONMENT=Development Auth__AllowDevLogin=true Auth__Username=simtest \
  Auth__PasswordHash="$HASH" Auth__JwtSecret="$(cat "$SIM_DIR/jwtsecret")" \
  nohup dotnet run --launch-profile http > "$SIM_DIR/backend.log" 2>&1 < /dev/null &
echo $! > "$SIM_DIR/pids"
cd "$ROOT/frontend"
nohup npx vite --host 127.0.0.1 --port 5173 > "$SIM_DIR/vite.log" 2>&1 < /dev/null &
echo $! >> "$SIM_DIR/pids"

for _ in $(seq 1 60); do
  tok=$(curl -s -X POST localhost:8080/api/auth/dev-login | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"],end="")' 2>/dev/null) && [ -n "$tok" ] && break
  sleep 1
done
[ -n "${tok:-}" ] || die "backend did not come up; see $SIM_DIR/backend.log"
printf '%s' "$tok" > "$SIM_DIR/devtoken"; chmod 600 "$SIM_DIR/devtoken"
echo "up. user: simtest, password in $SIM_DIR/password, dev token in $SIM_DIR/devtoken"
echo "API: curl -H \"Authorization: Bearer \$(cat $SIM_DIR/devtoken)\" localhost:8080/api/resttimer/current"
