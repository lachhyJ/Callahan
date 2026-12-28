#!/bin/bash
# Deploy Callahan on the NAS: pull latest main, rebuild, and record what's live.
# Invoked over SSH (forced-command, see .github/workflows/deploy.yml + README note),
# or run manually on the NAS for a rollback: ./deploy.sh <commit-ish>
set -euo pipefail

cd /mnt/tank/callahan

REF="${1:-origin/main}"

git fetch origin
git checkout main
git reset --hard "$REF"

# Docker's build context for the frontend is just frontend/, with no .git in
# it — so the version tag has to be computed here, where the real checkout
# is, and handed in via .env (which docker compose reads automatically,
# surviving sudo without needing -E). Only touches .env if it already exists,
# so a fresh host missing it still fails loudly at PROGRAM_DOCS_HOST_PATH
# below rather than this quietly creating one.
if [ -f .env ]; then
  sed -i '/^CALLAHAN_WATCH_COMMIT=/d;/^CALLAHAN_GIT_COMMIT=/d;/^CALLAHAN_GIT_BRANCH=/d' .env
  # The branch is always main here (the checkout above), so only the commit
  # is passed; vite.config.js defaults the branch to main. The sed still
  # clears a CALLAHAN_GIT_BRANCH line left by older deploys.
  echo "CALLAHAN_GIT_COMMIT=$(git rev-parse --short HEAD)" >> .env
  # What a freshly built watch app would be stamped with (bake-and-build.sh).
  echo "CALLAHAN_WATCH_COMMIT=$(git log -1 --abbrev=7 --format=%h -- watch-app)" >> .env
fi

compose=(sudo docker compose -f docker-compose.prod.yml)

# Build and up are two commands on purpose. `up -d --build` on Compose 2.38
# (on the NAS since the TrueNAS 25.10 upgrade) compares each container against
# the image tagged *before* the build, so a new image left the old container
# "Running" until the following deploy. A separate `up` reads the new tags.
# Fixed upstream in Compose 2.39.0.
#
# --pull picks up security updates to the base images, which the build cache
# would otherwise hold at whatever version was first downloaded.
"${compose[@]}" build --pull
"${compose[@]}" up -d --no-build

# Fail loudly if any service is not running the image its tag now points at,
# whatever the cause. Runs before .deployed_sha is written.
services=$("${compose[@]}" config --services)
stale=0
for service in $services; do
  container=$("${compose[@]}" ps -aq "$service")
  if [ -z "$container" ]; then
    echo "ERROR: $service has no container after up" >&2
    stale=1
    continue
  fi
  ref=$(sudo docker inspect -f '{{.Config.Image}}' "$container")
  running=$(sudo docker inspect -f '{{.Image}}' "$container")
  built=$(sudo docker image inspect -f '{{.Id}}' "$ref")
  if [ "$running" != "$built" ]; then
    echo "ERROR: $service is running $running but $ref is now $built" >&2
    stale=1
  fi
done
if [ "$stale" -ne 0 ]; then
  echo "Deploy failed. To fix: docker compose -f docker-compose.prod.yml up -d --force-recreate <service>" >&2
  exit 1
fi

# Each build leaves the previous images untagged ("dangling"); nothing else on
# the host prunes them (453 had piled up by 2026-09-29). Dangling images only -
# anything a container or tag still uses is kept. Never fails the deploy.
sudo docker image prune -f >/dev/null || true

git rev-parse HEAD > .deployed_sha
echo "Deployed $(cat .deployed_sha) ($(git log -1 --format=%s))"
