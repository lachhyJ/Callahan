# Syncing program changes into Callahan

Callahan has no in-app editor for workout templates, and that's deliberate,
not a gap waiting to be filled. Program changes (what's in Workout 1/2/3,
what sets/reps/rest/tempo each exercise targets) are decisions worth
considering and cross-referencing carefully — the program PDF (or a
conversation working through the change) is the actual authoring surface.
Callahan just needs to end up reflecting the decision once it's made.

So "editing the plan" isn't a feature — it's a short, occasional
conversation: tell Claude what changed, Claude updates the database
directly. This doc exists so that conversation doesn't have to start from
scratch each time.

## Two separate things share this document
The **Program page** renders the markdown file live on every request
(`ProgramController.GetContent()` reads and converts it each time, no cache), so
replacing the file is all it takes for that page to update. Nothing on this page
involves the database. This doc covers the *other* path: getting workout template
changes (sets, reps, rest, tempo) into the DB, which is a manual conversation.
Live rendering is deliberate: it is one small file read and one markdown pass for a
single user, so caching would add invalidation without saving anything measurable.

## Where the source file lives

The program document (markdown since 2026-09-08) is authored and stored in Nextcloud, not the
repo — the app serves a synced copy, mounted read-only at `/app/ProgramDocs`
and pointed at by `ProgramDoc:MarkdownPath` in the backend's prod env file. The host
directory behind that mount is a personal Nextcloud folder, so it's set per
host in an untracked `.env` (`PROGRAM_DOCS_HOST_PATH` — see `.env.example`)
rather than committed here.

The same folder syncs to the desktop Nextcloud client, so it's readable
locally too; the local path is recorded in the machine-level
`~/.claude/CLAUDE.md` rather than in this repo.

Worth reading directly when a conversation needs the actual program content
(exercise lists, rep ranges, run session protocols) rather than just being
told what changed — read the PDF instead of guessing or asking for a
transcription.

## The trigger

A cron job on the NAS (`check_program_pdf.sh`, in the app's data directory)
checks the program PDF's mtime daily and sends a notification when it has
changed. That's the cue to say "sync the PDF" or describe the change
directly — no need to wait for or rely on the notification if you already
know what changed.

**Every new program version has three checks, even when no gym numbers
changed:** the database tables (below), the warm-up heading, and the watch's
field step tables (both further down).

## What actually gets touched

Up to five tables, all in the SQLite DB on the NAS's data volume (the host
side of the `/app/App_Data` mount in `docker-compose.prod.yml`). The first
three cover the gym days; the last two cover the non-gym routines (the daily
ankle circuit and the Jump Block) that the v3 program folded in:

- **`WorkoutTemplates`** — the three program days (Id, Name, SortOrder).
  Renaming one is the only likely edit here; adding/removing a whole
  template is a bigger decision than a sync and would warrant its own
  conversation about scope, not just a data patch.
- **`WorkoutTemplateExercises`** — one row per exercise-slot within a
  template: `ExerciseId`, `ExerciseOrder`, `TargetSets`, `TargetReps`,
  `RestSeconds`, `Tempo` (e.g. `"2:1:X"`, nullable), `Cue` (the persistent
  per-slot note, nullable — see the exercise detail page). This is where
  most real changes land: a new target rep range, a different rest
  window, reordering exercises within a day, swapping which exercise
  fills a slot.
- **`Exercises`** — the exercise catalog (currently ~90 rows: the
  originally curated ones plus everything pulled in from the Hevy
  import). If a program change introduces an exercise that doesn't exist
  yet, it needs a new row here first (`Name`, `Category` — one of Push /
  Pull / Legs / Core / Cardio / Other) before a `WorkoutTemplateExercises`
  row can reference it. Check for an existing near-match first — the Hevy
  import left some naming inconsistencies (e.g. equipment-suffixed names
  like `"Bench Press (Barbell)"` alongside plain `"Bench Press"`) that
  are worth merging into rather than duplicating further.

- **`Routines`** — one row per non-gym routine (the daily ankle circuit,
  the Jump Block): `Name`, `Purpose`, `Cadence`, `Notes` (free text, holds
  the progression ladder and the introduce-over-3-weeks ramp), `SortOrder`.
  Notes is where most routine-level prose edits land.
- **`RoutineItems`** — one row per movement within a routine: `RoutineId`,
  `ItemOrder`, `Name`, `Prescription` (free text like `"45 secs/side"` or
  `"2x15"`), `Cue` (nullable). Adding, removing or represcribing a routine
  movement happens here. There is no exercise-catalog link — the `Name` is
  just text — so nothing upstream needs a row first, and deleting the last
  item leaves no `ItemOrder` gap to backfill.

`RoutineCompletions` (the per-day tick) is user data, never touched by a
sync — same standing as `WorkoutSessions`.

Nothing about a session that's already been logged changes — sets are
tied to `WorkoutSessions`/`ExerciseSets` by `ExerciseId` directly, not to
the template slot, so editing a template never touches history.

## The procedure

Same pattern used for every direct-DB change so far (the Hevy import,
exercise merges, tempo backfill, notes backfill):

1. Pull a fresh copy of the live DB down locally over SSH
   (`ssh <nas> "sudo cat <data-dir>/callahan.db" > copy.db`, then the same
   for `callahan.db-wal` into `copy.db-wal`). The live DB runs in WAL mode,
   so recent writes sit in the `-wal` until a checkpoint: a main-file-only
   copy was 3 days stale on 2026-11-09 and still passed `integrity_check`.
   Open the copy once locally so SQLite folds the WAL in, then note the row
   count and max date of a table that changes daily (`Activities`) so it's
   clear how fresh any number taken from it is.
2. Write the SQL, run it against the **local copy** first.
3. `PRAGMA foreign_key_check` on the copy, plus a spot-check query
   (`SELECT` the changed rows back out, read them, confirm they say what
   they should).
4. Only once that's clean: stop the backend container
   (`sudo docker compose -f docker-compose.prod.yml stop backend` — avoids
   a write race with the running app), **re-pull the live DB immediately
   before overwriting and check it hasn't moved since step 1** (row counts
   or max-id on `WorkoutSessions`/`ExerciseSets` — the tables a sync never
   touches — against the same query run on the step-1 copy). If they've
   moved, a session was logged in the gap: stop and re-diff against the
   fresh pull rather than overwriting, since the write-back only ever
   diffs the edited local copy and would silently clobber it. Only once
   the re-pull matches: apply the same SQL to the real file, re-run the
   foreign-key check, restart the backend.

   This guard exists because a read-modify-write race in this exact
   workflow hard-deleted a real workout session (#94) on 2026-09-25 — see
   `decisions.md` in the vault for the incident.

   **When Claude Code is doing this:** overwriting the live DB file (and
   sometimes the container stop/start) gets blocked by the harness's own
   safety classifier — a production-infrastructure write, not a bug.
   Expect this step to need Lachlan to run it himself. Claude prepares the
   corrected file and the exact command; Lachlan runs the swap. No
   credentials change hands — the file is already on his machine.
5. Confirm the API's actually serving the new values
   (`GET /api/workouttemplates/{id}/start`, or just check it in the app).

No migration is needed for ordinary data changes — `Tempo` and `Cue`
already exist as columns. A schema change (a genuinely new field, not
just new values) would need an EF Core migration, which is a different
and more involved conversation than "update this rep range."

## The warm-up section is a heading contract, not just prose

The active-workout screen's warm-up toggle (`GET /api/program/warmup` in
`ProgramController`) extracts one section of the markdown file by exact
heading text — everything under `### Universal gym warm-up` up to the next
heading of the same or higher level. There's a single warm-up shared by all
three gym templates, not one per day, so there's nothing to scope per
template — the endpoint just always returns that one section.

If a synced doc retitles or restructures that heading, `GetWarmup` starts
404ing (the toggle shows an error in the app rather than failing silently)
until the heading is fixed or `WarmupHeadingPrefix` in `ProgramController`
is updated to match. **Whenever a new program doc is synced, check that the
warm-up heading still starts with "Universal gym warm-up"** (or update the
constant) — same spirit as step 5 above, just for this one section instead
of the template tables.

## Field sessions: the watch step tables

The watch app's field mode runs Field 1 and Field 2 from `field-plans.json`,
a file beside the program document (same folder, so it reaches the server the
same way; it is not in this repo). The watch downloads it from
`GET /api/program/field-plans`, so a program change needs **no watch rebuild**
and no deploy. The tables are written by hand from the document; nothing
parses the prose.

Each plan stores a fingerprint of the `Field N — …` section it was written
from. When the section changes, the Routines page and the watch say the plan is
out of date until the plan is redone.

**On every new program version:**

1. Read both Field sections in full, including the text around the tables:
   rest times, "minimum version" rules, progressions ("3 sets → 4") and the
   finisher rotation are often only in prose.
2. For each step check name, number of reps or sets, rest (and whether it
   comes *before* each rep), set size and set rest, timed work, and whether it
   is in the minimum version. Check the finisher list.
3. Show Lachlan the tables, with anything the document doesn't state marked as
   a judgement, and get an OK before writing them.
4. Edit `field-plans.json`, then run
   `python3 scripts/field-plans/fingerprint.py "<program .md>"` and put the
   new fingerprints in.
5. After Nextcloud has synced, check the Routines page shows no "out of date"
   message.

Step fields: `name` (18 characters or fewer, it is also the block name),
`detail`, `count` (default 1), `rest` and `restMax` (seconds; with no `rest`
the watch waits for LAP), `before` (rest before every rep, including the
first), `setSize` and `setRest`, `work` (seconds; the rep ends by itself),
`min` (in the minimum version), `warmup`, and `choose` (a list of steps to
pick one from, or skip).

**A watch rebuild is only needed** when a step needs behaviour the fields above
can't express (for example a distance- or heart-rate-triggered rep).

## What this doesn't cover

Bigger structural changes — a new training block entirely, restructuring
which exercises group into which day, adding a fourth template — are
program decisions on a different scale than a sync. Worth a proper
conversation about what's actually changing and why before touching the
database, same as any other real feature request.
