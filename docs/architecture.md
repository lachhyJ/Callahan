# Architecture

Callahan is a single-user training tracker: gym workouts, running, and Ultimate Frisbee,
with wellness and activity data pulled from Garmin Connect. It runs as four long-running
containers plus a nightly sync job on a home NAS behind a Cloudflare tunnel. The same web
build also ships as a native iOS app with widgets, and a Garmin watch app records sessions
and runs the rest timer on the wrist.

This page describes how the pieces fit together. For *why* they're arranged this way, see
[decisions.md](decisions.md).

## The system at a glance

```
  Garmin watch app ─── Bluetooth ───▶ iOS app + widgets      Browser
        │                              (Capacitor)              │
        │ HTTPS (via the phone)             │                   │
        └───────────────┬───────────────────┴───────────────────┘
                        ▼
                 Cloudflare tunnel
                        ▼
              ┌───────────────────┐
              │ frontend          │  nginx serving the Vite build
              └─────────┬─────────┘
                        │ /api/*
              ┌─────────▼─────────┐      iCloud calendars (CalDAV)
              │ backend           │ ───▶ weather, web push,
              │ ASP.NET + SQLite  │      Anthropic API (taper consult)
              └────┬─────────┬────┘
                   │         │
     ┌─────────────▼───┐  ┌──▼────────────────┐
     │ garmin-sync-    │  │ watch-rebuild-    │ ──▶ my laptop, to rebuild
     │ trigger         │  │ trigger           │     the watch app
     └─────────────┬───┘  └───────────────────┘
                   ├──▶ Garmin Connect (unofficial client)
     nightly cron ─┘
     (same image, docker run --rm)
```

| Piece | What it is | Notes |
|---|---|---|
| `frontend` | nginx serving the built React SPA | Also owns the CSP and security headers. `connect-src` is substituted at image build time so local dev can reach a different API origin |
| `backend` | ASP.NET Core Web API (.NET 10), EF Core over SQLite | The only thing that touches the database |
| `garmin-sync-trigger` | Python sidecar, stdlib HTTP server | Runs a sync on demand and pushes activity names back to Garmin, without a Docker socket or a C# reimplementation. Same image as the cron job, different entrypoint |
| `watch-rebuild-trigger` | Python sidecar | Behind one optional button that asks my laptop to rebuild the watch app. It takes no input from the request |
| nightly cron | `docker run --rm` of the sync image | Pulls activities and wellness on a schedule |
| iOS app | Capacitor shell around a webview, plus a widget extension | Loads the live site rather than bundling the build, so a push updates web and app together |
| watch app | Garmin Connect IQ, in `watch-app/` | Field, club and gym modes |

## Request path

A page load hits nginx, which serves the SPA shell and static assets. Every data call goes
to `/api/*`, proxied to the backend.

Auth is a single credential in config plus a JWT, held in `localStorage` and attached by a
shared `apiFetch` wrapper. That wrapper treats any 401 as an expired session and clears the
token — which is why the backend explicitly returns 404, not 401, for unmatched `/api/*`
routes (see [decisions.md](decisions.md#authorization-is-deny-by-default-and-unmatched-api-routes-are-explicitly-404)).

Authorization is deny-by-default via a fallback policy, and the routes that don't need a
login opt out explicitly. One group of those is `/api/widget/*`: the home and lock screen
widgets can't read the app's token, so they send a narrow key that unlocks only those
read-only routes.

## Backend layers

```
Controllers/     one per resource group
   │
   ▼
Services/        the parts worth testing in isolation
   │
   ▼
Data/            AppDbContext ──▶ Migrations/ ──▶ SQLite
```

`Services/` is where the domain logic lives, much of it pure functions over data the
controller has already fetched. That's what makes the interesting parts unit testable
without a database:

- **`FieldGeometry`** — the GPS analysis for tournament games. Takes a per-second position
  track and returns on-field / off-field segments, points played, and live-play seconds, by
  fitting a field frame to the game's own fast running. A port of the Python reference in
  `scripts/ultimate-stream-explore/fieldgeometry_v2.py`.
- **`LapFieldClassifier`** — wraps `FieldGeometry` with the lap-boundary logic and the
  fallback for un-lapped activities. Carries its own version constant, which is what the
  reclassify endpoint gates on.
- **`ClubSessionMetrics` / `GameplayPoints`** — distance and sprint figures for club
  training, and point-by-point analysis from the watch's lap presses.
- **`UltimateSessionClassifier` / `GarminStrengthMatcher`** — tag a newly synced activity,
  and attach Garmin's strength recording to the gym session already logged.
- **`LiftProgress` / `LiftMath`** — per-exercise progression, including the three-way
  choice of measurement basis (e1RM, set volume, or assisted rank).
- **`MonthlyReportBuilder`** and friends — the deterministic monthly report, including its
  verdict classifier and wellness summary.
- **`ReadinessInsightCalculator`** — a pure function over a wellness day plus its trailing
  28-day window, producing per-metric baseline comparisons.
- **`SoftDeletePurgeService`** — a daily background job that permanently removes sessions,
  activities and quotes a week after they were deleted. A recording that came from Garmin
  leaves a bare row holding its id, so the next sync doesn't import it again.
- **`TaperPhaseCalculator`** — deterministic step-taper percentages. `TaperConsultService`
  is the strictly-additive LLM path alongside it, on a separate code path that can fail
  without affecting the numbers.
- **`WeekSoFarBuilder`** — how much of the program's week is done, shared by the widget and
  the planner.
- **`Calendar/`** — a small CalDAV client and iCalendar reader and writer. It is off unless
  credentials are configured.
- **`Tonight/`** — the evening widget's agenda and weather.

The rest timer is scheduled on the server and held in memory, which is what lets the watch,
the lock screen and the web app all act on the same one.

## Data model

SQLite via EF Core. The shape splits roughly four ways:

**Gym.** `WorkoutTemplate` → `WorkoutTemplateExercise` defines the program;
`WorkoutSession` → `ExerciseSet` records what was actually done, with a nullable link back
to the template. `Exercise` carries muscle-group tags and boolean flags for assisted and
time-based movements. A time-based set (a plank, a hold) records a nullable
`ExerciseSet.DurationSeconds` instead of a rep count, and every volume / e1RM read filters
those rows out. Garmin's figures for the session are columns on `WorkoutSession`, with the
heart-rate stream in its own table.

**Activities.** `Activity` covers runs and Ultimate. It carries a set of
`ActivitySessionType` labels through an `ActivitySessionTag` join — one is the primary
(`Activity.ActivitySessionTypeId`, which drives the row label and the on/off-field
analysis gate), the rest ride along for the calendar and the monthly breakdown. A session
type has a `Family` (`Run` / `Field` / `Ultimate`) independent of the activity's own
Garmin type, so the two field-conditioning types classify on either a run or an Ultimate
activity. Child entities hang off `Activity`: `ActivityLap` (tabular, aggregated),
`ActivityTrack` (one large columnar JSON blob per game, loaded only when explicitly
included), `WatchSession` → `WatchBlock` (the named blocks recorded on the watch) and
`GameplayAnalysis` (per-block opt-in and hand corrections to lap presses). `Tournament` and
`Season` group activities for the competitive calendar.

**Planning and routines.** `PlanSlot` describes the program's week and `PlanSlotWeek` holds
one week's changes. `Routine` → `RoutineItem` and `RoutineCompletion` cover short circuits
that aren't gym sessions. When the calendar is configured, it owns the day and time of a
session and the database keeps only a link.

**Wellness and derived.** `DailyWellness` holds typed nullable columns per Garmin metric
plus a raw JSON hedge, with weigh-ins in `BodyWeight`. `MonthlyReport` snapshots a whole
report as JSON with a schema version, rebuilt in place when that version falls behind.

Two storage conventions run through this, and they're deliberate rather than inconsistent:

- A real child table for anything tabular, aggregated or filtered. A JSON blob only for
  data that is read whole, rarely queried, and whose schema is still settling.
- Every `decimal` in the model is mapped to a SQLite REAL column, model-wide, so
  server-side numeric comparison behaves numerically.

## Frontend

React (Vite), plain CSS with a token spine in `index.css` — three layers: primitives,
semantic tokens, then component consumption. Charts are hand-rolled SVG on a shared
pattern rather than a charting library; only the drawing is shared, since the dimensions
genuinely differ per chart.

State lives in a few small modules rather than a store library: `activeWorkout.js` and
`restTimer.js` persist an in-progress session to `localStorage` so it survives a reload,
`persistedSlot.js` generalises that, `swrCache.js` paints the landing pages from the last
fetch, and `usage.js` records navigation events.

Pure logic — plate maths, date handling, session-type inference, formatting — lives in
plain modules with unit tests. A few components are tested by server-rendering them, with
no jsdom. A Playwright suite compares screenshots of the main screens, and drives the
workout page (ticking, rests, holds, supersets, saving) in a real browser.

`dateUtils.js` is worth calling out. Every date helper here is pure-local or pure-UTC for
its whole parse-manipulate-format round trip, never mixed, and session dates are stamped
with `trainingDayIso` rather than the current clock.

## Native iOS

`frontend/ios/` is a Capacitor shell whose webview points at the live site. It exists for
things a PWA cannot do on iOS:

- A rest beep that plays through the hardware silent switch, ducks music rather than
  stopping it, and fires while backgrounded — an `AVAudioSession` combining `.playback`,
  `.mixWithOthers` and `.duckOthers`, with an `AVAudioPlayer` armed against the audio
  hardware clock so a suspended app can still make a sound.
- A Live Activity for the open workout, on the lock screen and Dynamic Island, with buttons
  to tick a set and adjust or skip the rest. They run as intents in the app process, so
  native owns the rest end-time while the activity is live and JS adopts it on resume.
- Local notifications on the device clock, replacing the server push on this target.
- Home and lock screen widgets: training overview, the week so far, training status,
  tonight's plan and a daily quote. They open the app through a fixed table of
  `callahan://` routes.
- The Bluetooth link to the watch (below).

Everything else is the same React build. Web and UI changes need no Xcode rebuild.

## Garmin watch

The watch app has three paths to the rest of the system, each chosen for what it has to do:

- **Reading** goes to the server over HTTPS: the gym rest timer and the field session step
  plans.
- **Writing to a locked phone** goes over Bluetooth: marking a set done, which iOS wakes the
  app to handle. Skip and ±15s are sent both ways.
- **Session data** travels inside the recording. The app writes block details into the
  activity file as developer fields on each lap, and the Garmin sync reads them back out.

## Deployment

Push to `main` runs the deploy workflow: tests, then join the server's private mesh
network, then SSH in over a key restricted to a single wrapper command. The wrapper fetches,
hard-resets to the pushed commit, builds, brings the containers up, checks that each one is
running its new image, and records the deployed SHA. Pushes that only touch documentation
don't deploy.

Rollback is the same workflow dispatched manually with a specific commit SHA.

Tests gate the push path only — the rollback path skips them deliberately, since requiring
`main`'s tests to pass before deploying a known-good older commit would block the fix
exactly when it's needed.
