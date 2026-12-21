# Shared by the sim-env scripts. Source it, don't run it.
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
PRIMARY="$(git worktree list --porcelain | awk '/^worktree /{print $2; exit}')"
SIM_DIR="$ROOT/.sim-env"          # gitignored: throwaway secrets, pids, logs, build output
mkdir -p "$SIM_DIR"
is_worktree() { [ "$ROOT" != "$PRIMARY" ]; }
die() { echo "sim-env: $*" >&2; exit 1; }
