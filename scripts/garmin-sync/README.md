# Garmin sync

Pulls recent runs from Garmin Connect into Callahan via the same
`/api/activities` endpoint the app's own "Log activity" form uses. Not
CI/CD — this is a NAS cron job, same manual-deploy philosophy as the rest
of Callahan (see the repo's `docs/program-sync.md` for the general
pattern this follows).

## Setup (on the NAS)

TrueNAS SCALE's host Python has no pip/venv (`apt` is locked down on the
appliance OS), so this runs as a Docker container instead of a host venv,
joined to the same compose network as the app so it can reach the
backend by service name (`http://backend:8080`) without publishing any
extra ports.

```bash
cd /mnt/tank/callahan  # or wherever the repo's checked out
sudo docker build -t callahan-garmin-sync scripts/garmin-sync/

cp scripts/garmin-sync/.env.example /mnt/tank/callahan-data/garmin-sync.env
# edit garmin-sync.env with real credentials — it's outside the repo and
# gitignored either way, same reasoning as backend.env. Set
# CALLAHAN_API_BASE=http://backend:8080 (the compose service name, not
# localhost — this runs as a separate container, not inside the backend's).

mkdir -p /mnt/tank/callahan-data/garmin-sync-state
# persists garth's Garmin session token and the cached Callahan JWT across
# cron runs (a --rm container's home dir doesn't survive between runs
# otherwise) — HOME is set to this in the docker run below.
```

## Scheduling (TrueNAS Cron Task, not a raw crontab)

TrueNAS SCALE schedules cron jobs through its own middleware (`cronjob.create`
via `midclt`, same as the existing `callahan-pdf-watch` job) rather than a
plain crontab file — `sudo crontab -e` won't show or affect it. Create via:

```bash
sudo midclt call cronjob.create '{
  "enabled": true,
  "stdout": true,
  "stderr": true,
  "schedule": {"minute": "30", "hour": "23", "dom": "*", "month": "*", "dow": "*"},
  "command": "(docker run --rm --network callahan_default --env-file /mnt/tank/callahan-data/garmin-sync.env -e HOME=/data -v /mnt/tank/callahan-data/garmin-sync-state:/data callahan-garmin-sync >> /mnt/tank/callahan-data/garmin-sync.log 2>&1)",
  "description": "callahan-garmin-sync",
  "user": "root"
}'
```

Two non-obvious things baked into that command:

- **`stdout`/`stderr` must stay `true`.** TrueNAS's naming is inverted from
  what it sounds like — `true` means *suppress* (redirect to `/dev/null`),
  not capture. Worse: whenever it's *not* suppressed and the cron user has
  an email configured, TrueNAS auto-emails the full output on every run
  ("CronTask Run"). Neither behavior is separately toggleable in this API.
- **The command is wrapped in `( ... >> file 2>&1 )`, a subshell with its
  own redirect.** TrueNAS appends its own `> /dev/null 2> /dev/null` *after*
  whatever command you give it — without the subshell, that outer redirect
  overrides a plain trailing `>> file 2>&1` and silently empties it. The
  parens make our redirect apply inside, before TrueNAS's suppression wraps
  the (now-empty) outside.

The net effect: real output lands in `garmin-sync.log`, TrueNAS's own capture
sees nothing, so no job-run email. Confirmed 2026-08-15 by checking
`logs_excerpt` on a manually triggered run (`midclt call cronjob.run 5`) —
empty, while the log file had the full run output.

Daily is enough — this isn't a live feed, and the 14-day lookback (see
`--days`) means a missed run or two doesn't lose anything; re-synced
activities are idempotent via `GarminActivityId`.

Every deploy rebuilds this image: the `garmin-sync-trigger` service in
`docker-compose.prod.yml` builds `scripts/garmin-sync` and tags it
`callahan-garmin-sync`, the name the cron runs. The manual `docker build`
above is only needed on a fresh host before the first deploy.

## On-demand sync (the app's "Sync Garmin" button)

Separate from cron: `docker-compose.prod.yml` runs an always-on
`garmin-sync-trigger` service built from this same directory, with its
entrypoint overridden to `trigger_server.py` — a tiny stdlib HTTP server
(no new deps). It has **no host port**; only the backend reaches it, at
`http://garmin-sync-trigger:8099`, via `POST /api/sync/garmin` (which the
Dashboard and Games "Sync Garmin" buttons call). On each request it runs
the same `cmd_sync` (+ `cmd_sync_wellness` when `?wellness=1`) this script's
default mode does, one at a time (a second concurrent request gets `409`).

It reads the **same** `/mnt/tank/callahan-data/garmin-sync.env` the cron job
uses. Two optional knobs there:

- `TRIGGER_TOKEN` — shared secret. If set, the backend must send the same
  value as `Sync__TriggerToken` in `backend.prod.env`. If unset, the trigger
  accepts any request from the compose network (fine for this single-user
  setup behind Cloudflare).
- `TRIGGER_SYNC_DAYS` / `TRIGGER_WELLNESS_DAYS` — lookback windows
  (default 14 / 3).

Enable it by setting `Sync__TriggerBaseUrl=http://garmin-sync-trigger:8099`
in `backend.prod.env` (see `backend.prod.env.example`); leave it blank and
the button 502s with a clear message, everything else unaffected. The
nightly cron `docker run --rm` is untouched — the button is additive and
every write is idempotent, so the two can even overlap harmlessly.

`deploy.sh` runs `docker compose ... build` then `up -d`, which (re)starts this
service on every deploy, and since it's tagged `callahan-garmin-sync` that
same build refreshes the cron's image.

## Garmin renames (`--push-names`)

Callahan's only write to Garmin. When a session type is set by hand on an
activity still on Garmin's default name (`<City> Ultimate Disc`,
`<City> Running`), the backend queues a name on it (`GarminActivityNamer`)
and calls the trigger's `POST /push-names`, which answers `202` at once and
pushes in a background thread under the same one-at-a-time lock. Every sync
run (cron and button) also pushes whatever is still queued at its end, so a
missed kick only delays a rename.

Each push re-reads the live Garmin name first and skips the activity if it
was renamed in Garmin since the last sync: a hand name always wins. The
exception is a name typed on an activity page in Callahan (`PUT
/api/garmin-names/{id}`), which is pushed regardless and from then on is
treated as a hand name itself. Run it on
its own with `--push-names` (add `--dry-run` to only log what it would do).

## Mapped activity types

`TYPE_MAP` in `garmin_sync.py` currently covers:

- `running` → Running
- `ultimate_disc` → Ultimate (confirmed 2026-08-14 via `--dump` against
  real logged "Melbourne Ultimate Disc" sessions)

Everything else Garmin reports (snowboarding, hiking, ...) is deliberately
unmapped — those activities are logged and skipped, never guessed at or
defaulted to an existing type. To add a new sport, run `--dump` after
logging a real session of that type on Garmin, find its `typeKey` in the
output, and only add it to `TYPE_MAP` once you've confirmed it against
real data — not by guessing from Garmin's UI label.

**Strength training is handled separately, not via `TYPE_MAP`.** A gym
session already exists in Callahan as a manually-logged `WorkoutSession`
before Garmin ever syncs it, so a Garmin strength activity doesn't create
its own record — it's matched to the `WorkoutSession` on the same date
whose `StartedAt` falls within 45 minutes of the Garmin activity's start,
via `POST /api/garmin-strength` (see `GarminStrengthController`,
`STRENGTH_TYPE_KEYS` in `garmin_sync.py`). Zero or multiple same-day
unlinked sessions overlapping that window can't be resolved automatically
and land in a manual-review list instead (`GET /api/garmin-strength/pending`
— link/dismiss each from there).

`strength_training` (typeId 13) confirmed 2026-09-20 via `--dump` against 4
real logged sessions (2026-09-11, 09-12, 09-14, 09-18).

## Wellness discovery (`--dump-wellness`)

Before any wellness sync gets built, run this to see what Garmin's
sleep/HRV/readiness/etc endpoints actually return for Lachlan's specific
watch — field names inside these payloads are undocumented and
version-dependent, and training readiness only exists on newer watch
models, so the schema has to come from real output, not a guess.

```bash
sudo docker build -t callahan-garmin-sync scripts/garmin-sync/
sudo docker run --rm --network callahan_default --env-file /mnt/tank/callahan-data/garmin-sync.env -e HOME=/data -v /mnt/tank/callahan-data/garmin-sync-state:/data callahan-garmin-sync --dump-wellness
```

No Callahan calls, nothing is synced. Defaults to yesterday's date (today's
sleep/readiness haven't finished Garmin's overnight processing); pass
`--wellness-date YYYY-MM-DD` to probe a specific day. Run it for at least
two different dates — a normal night and one after a hard session — so you
can tell which fields actually vary from which are constant-null for this
watch. Each probe call is independent and wrapped in its own try/except, so
one missing method or 404 doesn't blank the rest of the dump.

**Confirmed 2026-08-25** against Lachlan's watch (two dates): sleep
(duration + deep/light/rem/awake splits + overall score/qualifier), HRV
(last-night avg, weekly avg, status), and training readiness (score, level,
feedback) are all populated — nothing came back permanently null. Training
readiness returns *multiple* readings per day (a morning baseline, then an
update once activity is logged); the sync takes the latest by timestamp.
`get_stats` alone already carries resting heart rate and body-battery
high/low, making `get_rhr_day` and `get_body_battery` redundant for our
purposes — the sync only calls `get_sleep_data`, `get_hrv_data`,
`get_training_readiness`, `get_stats`, and `get_training_status`
(5 requests/date). Also confirmed: the `calendarDate` Garmin
returns matches the date queried (the wake-up morning), so `DailyWellness.Date`
keys consistently off the date passed to the API with no off-by-one risk.

## Stream discovery (`--dump-stream`)

Pulls the per-second GPS-speed / heart-rate stream (`get_activity_details`)
for every Ultimate activity in a date window and prints it as one JSON array
to stdout — the raw material for the offline on/off-field segmentation
explorer in `scripts/ultimate-stream-explore/`. No Callahan calls, nothing
is synced.

```bash
sudo docker build -t callahan-garmin-sync scripts/garmin-sync/   # only if the script changed
sudo docker run --rm --env-file /mnt/tank/callahan-data/garmin-sync.env -e HOME=/data \
  -v /mnt/tank/callahan-data/garmin-sync-state:/data \
  callahan-garmin-sync --dump-stream --start 2026-04-10 --end 2026-04-12 > tourney-stream.json
```

`--start` / `--end` (both `YYYY-MM-DD`, inclusive) are required, or
`--activity-id` for a single one. Per-activity progress — sample count and
median spacing — goes to stderr; the JSON payload is the only thing on
stdout, so redirecting it to a file is clean. The `--network` flag isn't
needed here (this mode never calls the Callahan API). Each object carries
`metricDescriptors` + `activityDetailMetrics` verbatim plus a best-effort
`sampleCount` / `medianSampleSpacingSec`, because whether Garmin honours the
high `maxchart`/`maxpoly` request is one of the things this dump answers.

`--dump-track` is the same selection but emits the *projected*
`{startEpochMs, sampleCount, medianSpacingSec, samples:{t,lat,lon,spd,hr?}}`
shape — exactly what the normal sync PUTs to `/api/activities/{id}/track`.

## GPS tracks in the normal sync

The default run also pushes the projected GPS track for any **Ultimate**
activity that doesn't have one yet (`trackSampleCount == 0` in the POST
response), to `PUT /api/activities/{id}/track`. That's the data geometric
on/off-field labelling runs on — the API stores it for every Ultimate
activity and only classifies the ones marked "Game". `--no-tracks` skips
it; `--force-tracks` re-pulls every in-window Ultimate track (capped to
`--days 30`, same as `--force-laps`) — use it after changing the projection
in `fetch_track`. `get_activity_details` is heavier than the lap call, so a
tournament weekend is fine but don't `--force-tracks` a wide window.

## Watch app data in the normal sync

Sessions recorded with the Callahan watch app carry the session type picked
on the watch and the block each lap belongs to, as FIT developer fields
(`callahan_type`, `callahan_block`, `callahan_kind`) on every lap. Garmin's
API doesn't return developer fields, so for each new Ultimate activity the
sync downloads the original recording, reads them with `fitdecode`, merges
consecutive laps of one block, and PUTs the result to
`/api/activities/{id}/watch-data`. A native recording has none of the fields
and sends nothing. Half time, marked from the watch's menu, is a lap with
`callahan_phase` 3; its start is sent so the gameplay analysis counts it as
neither a point nor a rest. That's one extra download per new Ultimate activity,
repeated on later syncs for 7 days while Callahan has no watch data for it, so a
failed upload retries itself. A session type picked by hand in
Callahan is kept; the late upload only adds the blocks. `--force-laps` re-reads them; Callahan then refreshes the blocks but keeps the
session type, which may have been changed by hand since.

### Backfilling a past date range

The normal sync counts back `--days` from today. To pull a fixed historical
window instead — e.g. a past tournament — pass `--start`/`--end`
(`YYYY-MM-DD`, inclusive, both required). New activities in the window get
their laps and (for Ultimate) tracks fetched automatically; `--force-*`
isn't needed for a first backfill. Keep each run to one weekend so a
`get_activity_details`-per-game rate-limit stops cheaply (the run is
resumable — just re-run it).

```bash
sudo docker run --rm --network callahan_default --env-file /mnt/tank/callahan-data/garmin-sync.env \
  -e HOME=/data -v /mnt/tank/callahan-data/garmin-sync-state:/data \
  callahan-garmin-sync --start 2026-04-10 --end 2026-04-12
```

The activities land unclassified; set each to session type "Game" in the
app (or `POST /api/activities/laps/reclassify?force=true` once they're all
classified) to compute the on/off-field split.

## Wellness sync (`--wellness`)

```bash
sudo docker run --rm --network callahan_default --env-file /mnt/tank/callahan-data/garmin-sync.env -e HOME=/data -v /mnt/tank/callahan-data/garmin-sync-state:/data callahan-garmin-sync --wellness
```

Syncs the last `--wellness-days` days (default 3, ending today) to
`PUT /api/wellness`, upserting by date. 3 days is enough to tolerate two
missed cron runs; wellness data is final within 24-48h so a wider default
window would just cost more Garmin requests for no benefit. Add `--dry-run`
to print payloads without writing. Rate-limit safe: 1s pause between dates,
aborts the run (rather than retrying) on a 429.

**Scheduling:** two TrueNAS cron entries, both running `--wellness` —
7am, 9am and noon (one entry, so last night's sleep is usually in for the
Tonight widget's morning view; a run before the watch has synced just finds
nothing yet) and appended to the existing 23:30 activities run (a second
chance if the watch synced late or an earlier run failed). Both are safely idempotent, so
overlapping runs just rewrite the same rows. Create that entry the same
way as the existing job (see Scheduling above), with `"hour": "7,9,12"` and its
own log file (e.g. `garmin-sync-wellness.log`); for the 23:30 entry, run the
container twice in the one `command`, once without `--wellness` and once with it
(edit it in place via `midclt call cronjob.update <id> '{...}'` or delete +
recreate). `--wellness` replaces the activity sync rather than adding to it, so
appending it to the existing run would stop activities. Keeping both in one entry
avoids a third TrueNAS cron job on the same schedule.

**Backfill:**

```bash
sudo docker run --rm --network callahan_default --env-file /mnt/tank/callahan-data/garmin-sync.env -e HOME=/data -v /mnt/tank/callahan-data/garmin-sync-state:/data callahan-garmin-sync --wellness --wellness-start 2026-07-26
```

One-off, manual, watched — **never on cron**. At 5 requests/date + 1s
sleep, 30 days is a couple of minutes; the plan is to come
back for 6+ months of history later, so start with a smaller window first
to confirm the rate limiter tolerates it and the field mapping holds
against older data before going wider. If Garmin rate-limits mid-run, the
script stops and logs the exact `--wellness-start` date to resume from,
rather than restarting the whole backfill from scratch.

**Backfilling just Training Status:** add `--wellness-status-only` to backfill
the Training Status columns (code, phrase, acute/chronic load, ACWR, VO2max) and
the Load Balance columns (three loads, their target ranges, the feedback phrase;
both ride the same `get_training_status` response) without a full wellness re-pull. It makes one Garmin call per day instead of
five and writes through `PATCH /api/wellness/training-status`, which only sets
the fields it's sent — a day's sleep / HRV / readiness are never touched, which
a full `--wellness` run would rewrite (and null, if a call came back empty).
Use it whenever a new column needs filling for past days.

```bash
sudo docker run --rm --network callahan_default --env-file /mnt/tank/callahan-data/garmin-sync.env -e HOME=/data -v /mnt/tank/callahan-data/garmin-sync-state:/data callahan-garmin-sync --wellness --wellness-status-only --wellness-start 2026-01-01
```

## First run / sanity check

```bash
sudo docker run --rm --network callahan_default --env-file /mnt/tank/callahan-data/garmin-sync.env -e HOME=/data -v /mnt/tank/callahan-data/garmin-sync-state:/data callahan-garmin-sync --dry-run
```

Prints what would be synced (built Callahan payloads) without writing
anything.
