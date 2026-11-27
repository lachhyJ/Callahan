# Rebuild-on-Mac trigger

The Dashboard's watch-token banner has a **Rebuild on Mac** button. It asks the
`watch-rebuild-trigger` sidecar to SSH to the MacBook and queue a Claude Code
thread (the same Remote Control path Moxie's `ask claude` uses). The thread runs
`scripts/garmin-watch-token/bake-and-build.sh` and reports when the `.prg` is
ready; copying it to the watch over USB is still manual. Its link arrives in the
Telegram Claude Code topic. The request carries no text: the prompt is fixed in
`callahan-watch-rebuild.sh`, so nothing sent from the web reaches the Mac.

## One-time setup

1. **Key (NAS).** In `/mnt/tank/callahan-data/watch-rebuild-ssh/`:
   `ssh-keygen -t ed25519 -N '' -f id_ed25519`, then fill `known_hosts` with
   `ssh-keyscan -t ed25519 <each Mac host>` and check the fingerprints.
2. **Env (NAS).** `/mnt/tank/callahan-data/watch-rebuild.env`:
   `WATCH_REBUILD_HOSTS=<wired LAN IP>,<Wi-Fi LAN IP>,<tailnet IP>`,
   `WATCH_REBUILD_USER=<Mac account>`, optionally `WATCH_REBUILD_TOKEN`.
3. **Script (Mac).** Copy `callahan-watch-rebuild.sh` to `~/` and `chmod +x` it.
4. **Authorized key (Mac).** Append to `~/.ssh/authorized_keys`, with the public
   key from step 1:
   `command="/Users/<you>/callahan-watch-rebuild.sh",restrict,from="<NAS LAN IP>,<NAS tailnet IP>" ssh-ed25519 AAAA… callahan-watch-rebuild`
   This is a separate key from Moxie's, so `moxie-ssh-gate.py` is untouched.
5. **Backend env (NAS checkout's `backend.prod.env`).** Set
   `WatchRebuild__TriggerBaseUrl=http://watch-rebuild-trigger:8098` (and
   `WatchRebuild__TriggerToken` if you set one above), then redeploy.

A 10-minute cooldown in the sidecar stops repeat presses stacking threads. If the
Mac is asleep the button reports it couldn't reach the MacBook.
