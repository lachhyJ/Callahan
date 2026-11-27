#!/usr/bin/env python3
"""Always-on HTTP trigger that asks the MacBook to start a "rebuild the watch
token" Claude Code thread. Compose service `watch-rebuild-trigger`, no host
port; only the backend's POST /api/watch-token/rebuild calls it.

It SSHes to the Mac with a key that exists for this one purpose. On the Mac
that key's authorized_keys line carries command="~/callahan-watch-rebuild.sh",
so whatever is sent, the only thing that can run is that script, which queues a
fixed prompt through ~/moxie-enqueue.sh. Nothing from the web request reaches
the Mac: the request carries no text at all.

Config (env):
  WATCH_REBUILD_HOSTS   comma-separated hosts to try in order (LAN wired, LAN
                        Wi-Fi, tailnet), kept out of the repo
  WATCH_REBUILD_USER    Mac account name
  WATCH_REBUILD_TOKEN   optional shared secret (X-Rebuild-Token)
  TRIGGER_PORT          listen port (default 8098)
Key + known_hosts live in /ssh (read-only mount): id_ed25519, known_hosts.
"""
import json
import os
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("TRIGGER_PORT", "8098"))
HOSTS = [h.strip() for h in os.environ.get("WATCH_REBUILD_HOSTS", "").split(",") if h.strip()]
USER = os.environ.get("WATCH_REBUILD_USER", "")
TOKEN = os.environ.get("WATCH_REBUILD_TOKEN") or None
COOLDOWN_SECONDS = 600  # a thread is a long-lived tmux session; don't stack them

_lock = threading.Lock()
_last_started = 0.0


def ssh_enqueue():
    for host in HOSTS:
        result = subprocess.run(
            ["ssh", "-i", "/ssh/id_ed25519", "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes",
             "-o", "ConnectTimeout=5", "-o", "UserKnownHostsFile=/ssh/known_hosts",
             "-o", "StrictHostKeyChecking=yes", f"{USER}@{host}", "rebuild"],
            capture_output=True, text=True, timeout=30,
        )
        if result.returncode == 0:
            return True, host
        last = (result.stderr or "").strip().splitlines()[-1:] or ["ssh failed"]
    return False, last[0] if HOSTS else "no hosts configured"


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self._send(200, {"ok": True}) if self.path == "/health" else self._send(404, {"error": "not found"})

    def do_POST(self):
        global _last_started
        if self.path != "/rebuild":
            return self._send(404, {"error": "not found"})
        if TOKEN and self.headers.get("X-Rebuild-Token") != TOKEN:
            return self._send(401, {"error": "bad token"})
        if not _lock.acquire(blocking=False):
            return self._send(409, {"error": "A rebuild request is already in flight."})
        try:
            wait = COOLDOWN_SECONDS - (time.time() - _last_started)
            if wait > 0:
                return self._send(409, {"error": f"A rebuild thread was started {int(COOLDOWN_SECONDS - wait)}s ago; check Telegram for the link."})
            ok, detail = ssh_enqueue()
            if not ok:
                return self._send(502, {"error": f"Couldn't reach the MacBook ({detail}). Is it awake?"})
            _last_started = time.time()
            self._send(200, {"ok": True})
        except subprocess.TimeoutExpired:
            self._send(502, {"error": "The MacBook took too long to answer."})
        finally:
            _lock.release()

    def log_message(self, fmt, *args):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
