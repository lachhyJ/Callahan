#!/usr/bin/env bash
# Mints a fresh 30-day Callahan auth token and prints it to stdout,
# nothing else. Run by bake-and-build.sh, which sets CALLAHAN_BASE_URL.
#
# Reads the Callahan username/password from a macOS Keychain item so
# nothing is typed into a terminal, script, or chat — see README.md for
# the one-time setup.
set -euo pipefail

SERVICE="callahan-app"
CALLAHAN_BASE_URL="${CALLAHAN_BASE_URL:?set by bake-and-build.sh}"

if ! command -v security >/dev/null; then
  echo "This script needs macOS Keychain (the 'security' CLI)." >&2
  exit 1
fi

# `|| true`: with pipefail, grep finding no "acct" line (no such Keychain item)
# would otherwise abort the script right here, silently, before the check below.
account=$(security find-generic-password -s "$SERVICE" 2>/dev/null | grep '"acct"' | sed -E 's/.*="(.*)"/\1/' || true)
if [ -z "$account" ]; then
  echo "No Keychain item found for service '$SERVICE'. See README.md to set one up." >&2
  exit 1
fi

# Credentials go to the HTTP request via environment variables read inside
# Python, not as command-line arguments (to python3, curl, or anything
# else) — argv is visible to any other local process via `ps` for as long
# as the process runs.
#
# The actual HTTP call goes through curl (via subprocess, body fed over
# stdin — never curl's argv either), not Python's urllib. Cloudflare's WAF
# fingerprints urllib's TLS/HTTP client signature and blocks it outright
# (a 403 with Cloudflare's own "error code: 1010" — nothing to do with the
# credentials), where curl passes through fine.
export CALLAHAN_ACCOUNT="$account"
export CALLAHAN_BASE_URL
export CALLAHAN_PASSWORD
CALLAHAN_PASSWORD=$(security find-generic-password -s "$SERVICE" -w)

token=$(python3 <<'PYEOF'
import json
import os
import subprocess
import sys

base_url = os.environ["CALLAHAN_BASE_URL"]
body = json.dumps({
    "username": os.environ["CALLAHAN_ACCOUNT"],
    "password": os.environ["CALLAHAN_PASSWORD"],
    # Asks the server for the watch flavour of the token: it records the mint,
    # so the Dashboard can nag about expiry and track whether the watch got it.
    "client": "watch",
})

result = subprocess.run(
    [
        "curl", "-s", "-X", "POST", f"{base_url}/api/auth/login",
        "-H", "Content-Type: application/json",
        "--data-binary", "@-",
        "-w", "\n%{http_code}",
    ],
    input=body,
    capture_output=True,
    text=True,
)

*body_lines, status_code = result.stdout.rsplit("\n", 1)
response_body = "\n".join(body_lines)

if result.returncode != 0 or status_code.strip() != "200":
    print(f"Login failed: HTTP {status_code.strip()}", file=sys.stderr)
    print(response_body, file=sys.stderr)
    sys.exit(1)

print(json.loads(response_body)["token"])
PYEOF
)

unset CALLAHAN_ACCOUNT CALLAHAN_PASSWORD

echo "$token"
