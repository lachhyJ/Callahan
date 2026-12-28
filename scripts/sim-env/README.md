# Simulator test environment (phone + watch + local backend)

For testing a change that spans the iOS app, the Garmin watch app and the backend
without a phone or watch. Everything here is throwaway and local; nothing touches
the NAS or the real phone build. Run from a **worktree** (the iOS script refuses
the primary checkout, which builds the real app).

```bash
scripts/sim-env/up.sh        # backend :8080 + Vite :5173, throwaway user "simtest"
scripts/sim-env/ios.sh       # build + install + launch the iOS app on the booted simulator
scripts/sim-env/watch.sh run # build the watch app against localhost and start the CIQ simulator
scripts/sim-env/watch.sh test # run the watch app's unit tests in the CIQ simulator
scripts/sim-env/down.sh      # stop only what these scripts started
```

State lives in `.sim-env/` (gitignored): password, JWT secret, dev token, logs.
The patches in this folder are applied for the build and reverted straight after,
so source is never left dirty. `git status` should be clean when you finish.

## What is real and what is stubbed

| Leg | In the sim |
|---|---|
| Watch polling `/api/resttimer/current` | **Real**, over HTTP to localhost |
| Phone app writing the current set / timers to the server | **Real** |
| Native iOS rest logic (`RestTimerStore`, card, server timer) | **Real** |
| Watch → phone Bluetooth message | **Stubbed.** The CIQ simulator cannot reach a phone. Fire the handler the message would reach with `xcrun simctl openurl booted 'callahan://debug-breather?ex=<exercise as the card names it>&set=1&of=3'` (iOS hook patch). |
| Garmin Connect's answer to "Connect watch" | **Stubbed.** `xcrun simctl openurl booted 'callahan://debug-pick?name=Test'` shows the confirmation. |
| Watch Bluetooth link and pings (the phone's watch icon) | **Stubbed.** `callahan://debug-pick?name=Test`, then `callahan://debug-bt?on=1` (or `on=0`) and `callahan://debug-ping`. The 35 s lapse is real. |
| Phone → watch reply (`ok`) | **Stubbed.** The watch patch calls `expectBreather()` itself on UP. |
| Live Activity visuals, locked-phone behaviour, real BLE | **Not testable here.** Real phone and watch only. |

Add new hooks to the patches the same way (stub one leg, keep the rest real), not by faking server data.

## Driving it

1. `up.sh`, then `ios.sh`. First launch shows the login screen: user `simtest`, password from `.sim-env/password`. Type it into the app only; never print it.
2. Start a workout in the phone app. The watch only shows a set once the phone has posted one: check `curl -s -H "Authorization: Bearer $(cat .sim-env/devtoken)" localhost:8080/api/resttimer/current`. Reps must be entered for the watch to arm its buttons.
3. `watch.sh run`. In the watch window: press UP until "Gym", then START.
4. Watch window buttons (simulator window 682x969): UP ≈ (52, 487), START ≈ (590, 332), DOWN ≈ (72, 632). Take a screenshot first, then click.

## Traps (each cost real time on 2026-12-22)

- **`Error: There is no data connection. Please connect an Android device to ADB.`** The simulator raises this on every `Communications.transmit` and it **freezes the watch app**. It is a macOS dialog the tooling cannot see or click. The watch patch makes `PhoneLink.send` a no-op for this reason. If the watch clock stops moving, a dialog is up: ask the user to click OK.
- **Never open `Settings > BLE Settings`** in the CIQ simulator. It raises a "Nordic COM port" dialog that also freezes it.
- **Watch shows `NO PHONE`:** the simulator rejects plain-HTTP web requests. Toggle `Settings > Use Device HTTPS Requirements` once (menu bar, via `app_menu`), then wait one poll (3 s). The setting resets whenever the simulator restarts.
- **Backend restarts with a new JWT secret invalidate the phone app's login and the watch's baked token.** `up.sh` keeps the secret in `.sim-env/`, so a plain re-run keeps both valid. If you delete `.sim-env/`, log in again and re-run `watch.sh`.
- **The label is hidden while `appSilent` is true.** With the transmit stubbed nothing ever answers pings, so the watch patch forces it false.
- **A worktree lacks gitignored files.** `ios.sh` copies `public`, `config.xml` and `capacitor.config.json` from the primary checkout and points `server.url` at `http://localhost:5173`. `up.sh` symlinks `node_modules`. The watch's `GeneratedAuthToken.mc` is baked by `watch.sh` and restored after the build.
- **Do not use `preview_start` from a worktree** (it serves the primary checkout). `up.sh` starts Vite by hand with the worktree as cwd.
- **`monkeydo` needs the simulator already running** (`watch.sh run` waits 8 s between them).
- `xcrun simctl` screenshots right after a tap can show the previous frame: capture twice.

## Done checklist

`down.sh`, then `git status --short` (should show nothing from this folder except edits you meant to make), and confirm nothing is listening on 8080 or 5173.
