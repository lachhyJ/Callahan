---
name: claim-check
description: Check the claims a piece of work rests on, and the claims it produces, before acting on either. Use when a plan or backlog item asserts something about this codebase that heavier work depends on ("this needs a migration", "extend the existing script"); when shaping or planning a feature from a backlog idea, whose "first X" / "new infrastructure" assertions set the scope and cost of the whole thing; when acting on a plan or prompt authored outside the current session; when running a parameter sweep or diagnostic over the Ultimate stream data; when tuning anything against the committed fixtures; when asked whether a displayed metric is meaningful or indicates a problem; when verifying that a migration, backup, or data repair preserved state; when a user reports symptoms in prose and asks why (even without the words "diagnose" or "root cause"); when a user attributes an observed UI effect to a specific cause ("why does marking it complete change the row height"); when a user asserts a factual premise about their own data or system state while asking for something else ("the import added junk", "nothing uses this", "that field is always empty"); and always before presenting a measured number or root cause as a finding — including a negative one ("not worth it") or a retraction. Trigger on "why is X wrong", "why did X happen", "why does X change Y", "X still fired after I stopped it", "diagnose", "sweep", "tune", "root cause", "is this stat useful", "did this change anything", or any conclusion about the app derived from a measurement rather than read directly.
---

# Claim Check

Internal skill for the Callahan repo. Not for publication.

It exists because many sessions across Aug–Sep 2026 hit the same failure: a
confident, plausible result that rested on an input nobody checked. The
worked examples below are the real incidents, kept concrete on purpose —
generic versions of these rules were already written down and got violated
anyway.

## The shape of the failure

An investigation produces a number. It's striking, internally consistent,
and matches what Lachlan already suspected. It gets reported as the
mechanism. It's wrong, because one of its inputs was never checked.

Nothing about the output looks wrong. A broken sweep and a genuine null
result print the same thing. A metric measuring the wrong component and a
metric confirming the hypothesis read the same. There's no downstream check
that catches this, which is why it has to happen at the inputs.

And it's most likely exactly when the result is most satisfying — a finding
that contradicts everyone gets scrutinised by reflex; one that confirms the
stated hunch gets reported.

## The request often won't announce itself as a diagnosis

The trigger words ("diagnose", "root cause") are the case that's easy to
catch. The ones that get missed:

**A prose symptom report is a diagnosis request.** "The beep went early and
fired twice" — no trigger word, but the deliverable is a root-cause claim
and a fix built on it. An iOS rest-timer session produced exactly that with
claim-check never loaded; the diagnosis mixed a claim readable from the code
(a React effect dep array re-firing a native call) with an unmeasurable
inference about CoreAudio clock semantics, and only separated them because
the agent happened to notice. When a user describes observed behaviour and
expects an explanation, that's the trigger — react to the shape, not the
vocabulary.

**A user's premise about their own data is a claim, not a given.** "Did the
import add a bunch of exercises I've never done — can we delete them?" The
premise was stated confidently and was backwards: one aggregate query showed
every imported row had logged history, and the only zero-history rows were
from the original hand-curated seed. Acting directly would have deleted
exactly the wrong set. The user is authoritative about intent and
priorities, not about what's in the database. When the justification for a
destructive action is an empirical claim and the claim is cheap to check,
check it first and report the inversion.

**"Can't reproduce it here" narrows the cause; it doesn't end the
diagnosis.** An iOS rest-timer bug failed at the gym and not at the desk, and
was nearly parked as unreproducible. But the differences between the two
places mapped straight onto the candidate mechanisms: Bluetooth headphones
connecting and dropping (audio route changes), a pocketed phone staying
screen-off longer, longer real rests leaving audio hardware cold, weaker
network. Several can be simulated at a desk. When a symptom only appears in
one environment, list that environment's concrete differences and test each
against the hypotheses before calling it flaky.

**A user attributing an effect to a cause has given you a hypothesis, not
evidence.** "Why does marking it complete change the row height?" names
`.completed` as the cause. Treat the *effect* as the claim and the *cause*
as untested — see the layout case in Phase 2.

## Phase 1 — claims arriving from a plan or backlog item

Before starting, list every claim about the current state of the code that
heavier work depends on, and open the actual file to confirm each one. A
plan written in an earlier session, or a `backlog.md` bullet, is a
hypothesis about the repo — not a fact about it, however carefully it was
shaped.

**Ceremony inflation.** A backlog item read "Persist rest duration per
exercise (schema change)" and invoked the backup-the-NAS-db-first
convention. `WorkoutTemplateExercise.RestSeconds` already existed and was
already migrated — the real gap was a missing write-back endpoint, a copy
of the existing `UpdateCue` pattern. Reading the model first would have
dropped the task a whole risk tier. So: any item claiming a migration,
schema change, or db backup gets checked against `backend/Models/` and
`backend/Migrations/` **before** the heavy path is invoked, never after.

**"Reuse the existing X" hides what X throws away.** A backlog item said the
agenda would read calendars "over the existing CalDAV login". True, but the
existing reader reduces events to a day plus a coarse time-of-day bucket, so
the exact times an agenda needs were not available, and it was first
misreported as "your main calendar isn't read". Whenever an item says reuse
X, read X's output type and list which fields the new feature needs that X
drops. A component being reachable is not the same as it exposing the data
the new use needs. The same goes for a reused path's *limits*: when a feature
moves an action off the main device so the app is opened less often (a watch
completing sets with the phone locked), list the reused path's bounded queues,
look-ahead lists, caches and expiry times and test each against the new longest
unattended stretch. A cap sized for frequent reopening is part of the contract.

**Name-based role inference.** An approved plan said to extend
`scripts/ultimate-stream-explore/explore.py` as "the existing offline
sandbox." That file is the *abandoned* speed-thresholding attempt, kept
deliberately as a record of why it failed; the live sandbox is
`segment.py`. The plan was read and approved with the wrong file named.
`scripts/ultimate-stream-explore/` is exactly the kind of directory that
retains dead attempts alongside live code — and the dead one often has the
more obvious name. Read the directory README, or the head of the file,
before naming any file as the thing to modify.

**Claims in a plan Claude just wrote.** A rev-2 plan, written and approved
in the same session, asserted FrisScore "has no project-docs setup." It had
a deliberate 3-file convention with a `session-template.md` saying "Do not
create new files." Executing as written would have overridden a standing
instruction; it was caught only because the executor listed the target
directory first. Authorship does not upgrade a claim to a fact. Before any
step that creates, overwrites, deletes, or restructures a target, re-open
that exact target and confirm the plan's stated precondition ("doesn't
exist", "is empty", "is stale") still holds. The plan→execute boundary is
the checkpoint; "I just wrote this" is not verification.

**"First X" claims in a shaping pass.** A calorie-photo backlog idea said the
backend had no outbound API key or call today, so "first outbound API key"
was listed as new infrastructure. `TaperConsultService` already calls the
Anthropic API with an `Anthropic__ApiKey` env var and degrades to a 503 when
it is unset. It was caught only because exploration happened to open
`Program.cs`, not because this skill fired. The same note's cost figure ("a
cent or two per photo") was unmeasured: priced from the model table it is
about right for a Sonnet-tier model and roughly 30x too high for Haiku-tier.
When shaping from a backlog idea, first list every "first X", "no existing Y"
and "new infrastructure" assertion in the item, grep the code for each, and
price any cost figure from the model table before scope is set.

**Recommending next work from the backlog.** Ranking backlog items by effort is
shaping too, so it needs the same check. A list recommended "use synced bodyweight"
as a small change because the backlog said it would replace "the constant behind
assisted / bodyweight load maths". No such constant exists: assisted lifts store
negative weight and bodyweight lifts store 0. The same list said the Due badge was
in-season only, which the code contradicted. Before putting a backlog item in a
recommendation list, grep for the one concrete code claim the recommendation rests
on. An effort estimate built on backlog prose is a claim, not a finding.

**"A simple rule will do" is a claim about a distribution.** A backlog item
for shortening exercise names on the Garmin field chose a rule (drop a
trailing parenthetical, cut at a word boundary) over a display-name column.
Nobody ran the rule on the real names: 22 of 71 were over 20 characters, and
the rule mangled many ("Single Leg Standing Calf Raise" became "Single Leg
Standing"). The column got built anyway after a rule-based version shipped.
When an item rejects a heavier option because a rule is enough, run the rule
over the actual population before building it and list every failure.

**Grep the vocabulary, not only the structures the request names.** A
handoff for moving from 3 gym templates to 2 named two coupling points.
Grepping the domain words and the counts they embed (`Gym N`, `gym3`,
`Field n`, `Club`, "3 a week") found about eight more: a streak rule
hard-coding 3, a widget fallback, a planner warning keyed on 2 Field
sessions, a readiness lookup assuming one active template per exercise,
static Plan-page copy, calendar title matching. Before laying out options for
renaming or adding a domain concept, grep its names and embedded counts, read
each consumer, and list which consumers each option breaks. The request
lists what its author knew about; the vocabulary finds the rest.

**"It won't fit" claims need a census.** Retrieval/RAG is only justified when
the corpus cannot fit in the context window, so the first step of any
retrieval-viability question is measuring it: total bytes and row count per
candidate free-text source, against the model's context and the per-request
budget. Callahan's entire free-text corpus (session, exercise and activity
notes) summed to about 4.6 KB across 156 rows, roughly 1200 tokens, which
fits in one prompt hundreds of times over. "Fits entirely, many times over"
is a complete answer, and the census also gives the size at which the answer
flips, which is the trigger condition worth recording.

**Symptoms from a stored note.** A rest-timer session opened with a
detailed push-subscription hypothesis built off a backlog item written
weeks earlier. By then the push notification arrived fine — the real
problem was only the in-app beep, and the whole first analysis aimed at the
wrong symptom. Restate the *current* observed behaviour with Lachlan before
diagnosing: "the notes say X is the problem — is that still exactly what
you're seeing?" A stored problem description is a hypothesis about the past.

**A pasted external prompt carries a timestamp its text doesn't show.** A
hand-written migration prompt's #1 gating question — "build the add-exercise
UI, or seed a one-off migration?" — was written against a backlog item that
had shipped the day before. One grep of `backlog.md` showed it closed and
deployed; following the prompt literally would have spent the first phase
reasoning about a decision that no longer existed. Any plan or prompt
authored outside the current session is a Phase 1 source: before acting on
its steps, verify every repo-state claim in it (open backlog item, missing
endpoint, absent UI) against the live repo, and report the stale ones before
planning. The claims it builds its whole structure on are usually the
cheapest to check.

The same goes for handoffs and cross-references in our own docs. A program-v4
handoff from a planning thread stated four premises as background: a routine
row kept "for history" (zero completions), an exercise row "from the Hevy
import" (seeded by a migration, zero sets), a field that "feeds" the week
planner (nothing reads it), and a "see session-log 2026-09-06/07" pointer to
text that does not exist. One query or grep settled each, and each would have
shaped the options offered. List every "kept for history", "came from Y",
"X uses this" and "see X" in a handoff and check it before writing options;
a pointer is a claim that its target says what the pointer says.

## Phase 2 — while measuring

**Pass swept parameters explicitly.** A sweep helper was written as
`def report(label, **kwargs)` and called as `report("WIN=80")` — the value
lived only in the label string and the function ran on its defaults. Pass
sweep values as positional or dict arguments to the function under test,
not as prose in a label.

**Identical rows are a bug until proven otherwise.** Four byte-identical
sweep rows are what exposed that one. That signal only appears because the
fixture data is clean; on noisier data the same broken harness produces
rows that differ slightly, which reads as a real small effect.

**A heuristic beating the optimum is a harness bug.** A plate-move sim
scored a greedy heuristic at 1070 moves against a "DP-optimal" 1126, and that
got reported before anyone objected. The optimizer searched only heavy-inside
stacks; the heuristic could produce any order. Whenever a heuristic is compared
to a computed optimum or bound, assert heuristic ≥ optimum on every row in
code: a violation means the two searched different spaces or scored different
objectives, and no number is readable until it's fixed. Check the objective
also charges every cost the real process pays, including at the ends: the same
sim first reported a 28–38% saving because it never charged loading from empty
or stripping at the end, and the optimizer exploited that. Counting the ends
cut it to ~3%.

**"No effect" needs its plumbing checked hardest**, because it's the result
that requires no follow-up work to accept. A finding that demands more
investigation gets stress-tested by the investigation. A null result ends
the inquiry.

**Prove the target — which copy am I talking to?** One session had a dev
server, a docker stack, and a prod deploy alive at once. Three near-misses,
one root cause: a dying dev server still held a port a container had just
claimed; the dev-server launcher resolved against the primary checkout
after the cwd moved to a worktree, so three pages were "verified" against
the previous commit; a screenshot caught a loading state the network panel
showed was fine. Before trusting any behavioural check, establish the
artefact under test is the one running — grep the served bundle for a
string literal only the new code has, `pgrep -lf` the process path, `lsof`
the port, compare a build version id. Once per environment, not once per
assertion. Pair this with "suspect the capture" for screenshots.

**Record the status code next to the number.** A timing-oracle check sent
12 login requests per variant; both medians came back at 2 ms — a clean
pass. The endpoint is rate-limited to 5/min, so requests 6–12 were 429s and
the median landed on those. It only unravelled because 2 ms was checked
against an independent expectation: bcrypt at the configured cost is
~143 ms, and a "pass" an order of magnitude faster than its own dominant
operation cannot be real. When a measurement is the evidence, log the
status / success indicator beside the metric and state the expected
magnitude *before* measuring. Security middleware — rate limiters, caches,
circuit breakers — returns fast, uniform, meaningless numbers.

**Compare in the native representation.** A TEXT→REAL migration was gated on
proving no stored value changed. Four successive checks each said values
*had* changed; every one was an artefact of moving data through text to
compare it (CLI rendering at 15 s.f., printf capping precision, printf on
NULL returning "0"). The failure count moved 188 → 107 → 39 as each
artefact was removed — which was itself the tell. Settled by comparing
inside the engine: attach the pre-migration copy, join on primary key,
NULL-safe compare. Zero differences across 2095 values. Never verify a data
transformation by exporting both sides to text and diffing; every
serialisation boundary is a false positive waiting to happen. A shrinking
discrepancy count means the instrument is the variable.

**Backups are a claim too.** Before seeding test rows, a backup was taken
with `cp db.sqlite backup`. WAL mode plus a live server meant `-wal` and
`-shm` weren't copied; restoring the main file under the newer WAL produced
`database disk image is malformed` — more destructive than the mutation it
was meant to undo. Recovery was luck (the damaged B-tree was a cache
table). For any datastore with sidecar files or an active writer, use the
engine's own backup (`sqlite3 db ".backup 'file'"` / `VACUUM INTO`), and
open the backup and integrity-check it before relying on it. An unverified
backup turns a reversible action irreversible while looking like the
opposite.

The same applies to a read-only evidence copy, where the failure is silent
staleness, not corruption. A main-file-only pull of prod was 3 days behind
its 3.5 MB `-wal`: 56 activities to 2026-11-04 against 57 to 2026-11-07, and
`integrity_check` passes on both. Copy with `.backup` (or include the
`-wal`), then record a changing table's row count and max date next to any
number taken from the copy.

**Probes on a live host are scoped to what they created.** Dry-run containers
were started from the same image as an always-on sync service, and cleanup by
image name stopped the service for about a minute. Record the IDs of anything
you start (or label it) and clean up by ID; list what else shares the image
before any bulk kill. Run a new CLI's range flags on a tiny window first and
confirm the bound held: a start-date flag silently overrode the days flag, so
a "one day" probe ran to today.

**"Why does X change the layout of Y" is measured, not read.** A user asked
why marking a row complete changed the bar's height, with before/after
screenshots. Reading the `.completed` rules showed only `background` and
`color` toggling — nothing dimensional — and three plausible-but-wrong
hypotheses came out of source reading alone. The real cause: an *empty*
`inline-flex` button has no baseline, so one is synthesised from its bottom
margin edge, making the row 4px taller than the same button with an icon in
it. Invisible in the stylesheet, because the trigger was the conditional
*content* of a sibling, not the class the user pointed at. An isolated
harness — real stylesheets, real markup, `getBoundingClientRect` before and
after, then toggling one attribute at a time — found it in three tool calls.
Build the smallest reproduction of the two states, measure both, bisect by
applying one candidate change at a time. A cause that's invisible in the
obvious source location is exactly where reading harder converges on a
confident wrong answer.

**Cleanup correctness is a property of the exit paths, not the cleanup
code.** An alarm sounded minutes after the user had saved and left the
screen. The teardown call that cancels it existed and read correctly — but
it lived in the `else` branch of an effect keyed on the resource's own
state, and neither exit path (save, discard) set that state to null before
navigating away, so the branch never ran. A second copy of the same bug sat
one layer down in native code: the workout-ended handler called a silent
`clear()` where every other caller used the variant that also notified the
subsystem holding the resource. For any "X fired / ran / held on after it
should have stopped": enumerate every path out of the owning scope (save,
discard, navigate-away, unmount) and confirm the teardown is reached on each
— do not verify by reading the teardown site, which looks correct in every
one of these bugs. Conditionally-reached cleanup (an effect's else branch, a
state-transition handler, a guard-gated block) is suspect by default: it
only runs when something else remembered to change the state that triggers
it.

## Phase 3 — before reporting anything measured

Write this out. Don't do it in your head — the whole point is that the
mental version doesn't survive the moment of having an interesting result.

```
CLAIM CHECK
Claim:             [the finding, one sentence]
Inputs:            [every component, dataset, measurement it depends on]
Weakest input:     [which one — and is it already flagged as unreliable
                   in backlog.md or the session log?]
Can it separate?   [does this distinguish the component being blamed from
                   its weakest input's failure mode?]
Evidence held out: [what was this checked against that it wasn't tuned on?]
Prior match:       [does it match what Lachlan already said? if so, what
                   extra check did that trigger?]
Instantiated?      [ran real values through the claim and watched the
                   output move the way the claim says?]
Converse checked?  [looked for records that fit the precondition but not
                   the predicted symptom, and explained each?]
Verdict:           [finding | hypothesis | needs more work]
```

**A count read off printed rows is an estimate; only an aggregate query is a
measurement.** Listing 78 activities and telling the user "17 Ultimate, 5
runs" still on default names was wrong: a later GROUP BY gave 14 and 8. The
total (22) matched, which hid the error. A count or breakdown goes through
`COUNT`/`GROUP BY`/`wc -l` before it is stated, never by scanning output,
and a matching total does not validate the breakdown.

**A count over a span cannot distinguish evenly sparse from holey.** "Half
the seconds have no HR reading" came from samples divided by time span. The
stream was irregular, about one sample every 2 s with a maximum gap of 17 s,
not 1 Hz with holes. Before describing coverage or density of a time series,
look at the inter-sample gap distribution (median, max, histogram), not just
count over span; the claim had already shaped a design decision before this
was checked.

**A split by provenance needs a validated discriminator.** Imported vs
app-logged sessions: `DeletedAt` was all NULL, `StartedAt` was backfilled by
the importer, `WorkoutTemplateId` was NULL for early in-app rows. Each gave a
confident 0/91 or 91/0. What worked was a provenance *artefact*: imported
timestamps are whole-minute, app-written ones carry milliseconds (78/13), and
it reconciled exactly against the import log and the primary-key range. A
column's name is a claim about its semantics. Check each candidate's actual
distribution (0% or 100% means it isn't discriminating), reconcile the chosen
split against an independent record, and state the discriminator next to the
number.

**Can it separate?** — the sharpest line. A metric built to show the
on/off-field labeller was over-counting measured "labeller output during
windows where the point detector found no events." The point detector was
*already documented in `backlog.md` as the unreliable part*. So the metric
couldn't tell "labeller over-counts" from "detector under-detects" — it
just blamed whichever one was already under suspicion. It produced a clean
67%→48% number that landed exactly on the stated hunch, and Lachlan refuted
it in one line from domain knowledge ("halftime is ~5 minutes, that
27-minute gap is multiple points"). When investigating component A, a
metric depending on component B measures the pair. If the answer here is
no, the verdict cannot be "finding".

**Evidence held out** — parameters were swept against the same six
committed fixtures in `tests/Callahan.Api.Tests/Fixtures`, with "these
numbers look more plausible now" as the acceptance bar. Eleven comparable
unseen games existed in production data and were only pulled in after
Lachlan pushed back; that's what `holdout_check.py` now exists for. Before
sweeping anything: inventory what data exists, reserve a split, and say
what the split is. Plausibility improves with tuning effort regardless of
correctness — a fit is not a validation.

**Prior match** — if the result agrees with what he already said, and the
measure was built after hearing it, that's not corroboration; the measure
was built by someone who knew the target. Name the extra check the match
earned. Agreement is a reason to look harder.

**Provenance of a document cited as evidence.** Asked what would justify a
different training-split structure, the answer leaned partly on the
rationale written in the program document — a document produced by earlier
sessions with the same user, i.e. a record of conclusions already jointly
reached. Lachlan flagged it: "you reasoned from the program document — which
is our own conclusions written down, so the agreement wasn't independent."
It reads like an external authority (structured, confident, reasoned) while
being a transcript of prior agreement; quoting it back produced the
appearance of corroboration with none of the substance. When a
user-supplied document is used as *evidence* rather than as *specification*,
establish whether it's an independent source or this collaboration's own
output. If the latter, cite it for what was decided, never for whether the
decision was right — and derive the actual evaluation from primary material
(the underlying data, schedule, or code), saying explicitly which parts are
independent.

**Instantiate it.** A claim that a fixed narrow rep range makes an
estimated-1RM metric redundant was presented as evidence-backed — the rep
ranges had been queried and confirmed. The premise was right and the
inference was backwards: a fixed rep *range* is the signature of double
progression, where reps climb between load increments, so the raw value is
flat while the normalised one moves. One worked example — same load, reps
3→8 — would have shown it, and the data to build one was already loaded.
Verifying the inputs made the reasoning feel checked when it wasn't. Before
stating any "metric X won't capture Y here", run two or three values the
system would really produce through the formula and watch which way the
output goes. Data verification and reasoning verification are separate
checks, and passing the first makes the second feel unnecessary.

**The converse check.** A date bug matched 31 of 83 production rows. Rather
than stopping there, the converse was run — rows matching the precondition
(early-morning start) but *not* the symptom. Eleven existed, already stored
with the "wrong" date, because the UTC bug happened to produce exactly what
the newly-requested training-day rule would. A forward-only "shift every
early-morning session" fix would have corrupted all eleven. After N records
match a defect signature, query for records that fit the precondition but
not the prediction and explain every one before acting — that's where a
wrong model shows itself, and in a repair it's the rows a confident fix
damages.

**A repair verified before its fix is live is a snapshot with an expiry.**
A date-attribution bug was confirmed, the code fixed on a feature branch,
the 31 damaged rows repaired — and because the repo deploys on merge to
`main` and the branch wasn't merged, the repair landed while production was
still running the buggy code. Every new row written in that window is
re-corrupted in exactly the class just repaired, and a "31 fixed, 0
remaining" check run then reads clean while fresh bad rows arrive. A data
repair and the code fix that prevents it are one change with an ordering
constraint: deploy the fix *first*, or if the repair must lead, state the
window's length and re-run the verification query *after* the deploy lands,
not before. Any "N corrected, 0 remaining" taken before the fix is live is
reported with its expiry attached.

**A shipped feature is verified against its inputs, not only its code.** A new
Routines section renders plans from a program document mounted on the NAS.
Post-deploy checks covered migrations, foreign keys, row counts and site
health; prod's copy of the document was still the old version, so the section
went live showing superseded content. It surfaced only in the docs pass. When
a change reads anything the deploy doesn't carry (a mounted file, a config, a
third-party feed), the post-ship check reads prod's copy of it: size, mtime,
or a string only the new version has. Plan steps that sit outside the code
path ("publish X", "Lachlan does Y") go to the backlog as their own items when
the build starts, or they drop out.

**Settle "live impact unknown" before ranking.** A finding written as
"contradiction confirmed, live impact unknown, check with <command>" is often
settled by one read-only probe of the running system (a log tail, a row count
on a read-only copy, a grep of the served bundle). In a code-health audit one
tail of the NAS sync logs settled two such findings in opposite directions:
the top-ranked bug had no live impact because the job was never set up that
way, while a lower-ranked "image may be stale" finding was live. Run the
probe before ordering findings by severity, and record which way it moved the
verdict. A log line the *current* code cannot emit is direct evidence the
deployed artefact is stale: grep the current source for the exact string.

**Classify each claim in the finding by how it was established.** A
root-cause finding usually bundles claims of very different strength — one
read straight from the code (a dep array re-firing a call), one inferred
from documented behaviour (a clock-semantics assumption), one measured. Tag
each as read / inferred / measured before presenting. A fix built on an
inferred mechanism carries different risk than one built on a verified one,
and if the claims are presented as one block the weakest inherits the
credibility of the strongest.

**Verdict** — report as hypothesis unless every line is clean. "One
candidate explanation, here's what would confirm it" costs a sentence.

## The bar doesn't drop for "no" or "never mind"

**Negative conclusions gate work too.** A visibly-wrong per-game field
frame was parked with a one-line "not worth it — version bump plus
reclassify, nothing surfaces it." Lachlan said try again. A real pass — ten
estimators, a quantified downstream-impact table — produced a defensible
close *and* showed that the obvious "clamp" fix would have broken two other
games. "Stop, don't fix this" redirects effort exactly as much as "here's
the fix"; it gets the same Inputs / Can-it-separate / Evidence-held-out
treatment. A parked item justified only by "not worth it" or "looks
invisible" is a hypothesis, not a verdict.

**A blocked verification route is not a downgrade.** A change touched
backend EF queries and UI; the planned "run it and look" was closed by auth
with only a bcrypt hash stored. The risk that mattered was query
translation, not pixels — an in-memory-SQLite harness against the real
DbContext retired exactly that risk with no auth, and the UI half was
reported as build-checked only. When the planned route is blocked, name the
specific risk it would have retired, find the lowest layer that still
exercises it, and state plainly what stays unverified. Don't downgrade to
"it compiles" and don't quietly widen what "verified" covers.

**A prediction of what users will see is a data claim.** A comparison was split
into subgroups keeping its minimum sample size and described as "some tiles may
go blank"; on real data every tile went blank, and it shipped. When a change
narrows the population behind a thresholded figure, count the real rows per new
group before describing the effect or shipping. Likewise "this push is docs
only, no deploy": state what a push triggers only after listing the files in the
unpushed range against the pipeline's path filters, and restate it if the range
changes (a later "commit the working tree" added a non-doc file).

**Present-tense docs from a dated log.** A decision log is true as of its date.
When writing "now", "only" or a count into durable docs from historical entries,
check each against the current code first (an entry said one test of a kind; the
codebase had six).

**Tuning against ground truth: score at the finest grain, split by label
provenance, fix the bar first.**
- Aggregates cancel. Per-session count error still hid misses cancelled by false
  positives; when ground truth has timing, match detections to it and report
  missed / double / spurious next to count error.
- A label is not independent of the instrument used to correct it. Presses
  placed by eye on a speed-against-time chart agree with a speed-onset detector
  by construction (6 s median start error against 19 s on live-recorded
  presses). Report the score separately on the uncorrected labels, say which
  subset the headline number comes from; the stored edit lists often carry the
  provenance.
- Write the pass criterion (numbers) before the sweep and compare unrounded
  values to it. A setting landing 0.001 under the bar is a near miss, not a pass.

**A retraction is a claim.** A safe-area layout bug was reported from a
screenshot, then withdrawn after comparing viewport meta tags — which
examined a different element than the broken one. The bug was real; the
retraction was asserted with more confidence than the original and never
verified. Withdrawing a finding needs evidence of the same standard as the
assertion, aimed at the same target, and prefers a direct measurement
(computed style / geometry) over an indirect proxy (source inspection,
config comparison). "Looks fine now" is not evidence a defect was
imaginary.

## When Lachlan asks whether a metric means something

**Read the computation, not the label.** Asked whether a "push vs pull"
stat flagged a real program problem, answering from the label would have
engaged that reading. The stat counted raw set counts over a fixed template
program — it measured the program's designed shape, not execution, and
would read identically every month forever. Same review, three more: a
"rebalance" prompt comparing non-substitutable categories, a distance total
summing GPS for shuttle sessions where GPS under-measures, a recovery line
restating a tautology. Every label was plausible; the implementation was
the tell. Separate "the metric is mis-specified" from "the underlying thing
is wrong" — only the first is visible from the code, and answering from the
label silently endorses the framing.

**Grep the anti-patterns the codebase already warns about.** A date util
opened with a comment: deliberately avoids `toISOString()`, which converts
through UTC and rolls local midnight back a day in a positive-offset zone.
Grepping `toISOString()` turned up three call sites doing exactly that, two
feeding a user-visible date — a real off-by-one for any session logged
before ~10am local. A documented "why we don't do X" is a spec for a bug
class; check every other call site honours it. Each hit is a candidate
until the offending expression is *executed* under the stated conditions
(`TZ=Australia/Melbourne node -e ...`), not reasoned about.

## Decide what counts as evidence first

At the start of an empirical task, write one short paragraph: what data
exists, what's being held out, what result would falsify the hypothesis.
Deciding this after the result is questioned is too late — by then every
case that could have been held out has been seen.

## Before delivering

Re-read this file and confirm:

1. Every claim that pulled in the heavier path (migration, db backup) was
   checked against the live model, not the plan's description of it —
   including a plan written this session or pasted in from outside it.
2. Every file named as the thing to modify was opened, or its README read.
3. Sweeps passed their parameter explicitly; identical rows were treated
   as a bug first.
4. The Phase 3 block was written out, not performed mentally.
5. Anything matching Lachlan's prior names the extra check it got.
6. Anything with an unclean gate is framed as a hypothesis — and so is any
   "not worth it" call or retraction.
7. The artefact measured was confirmed to be the one that changed; every
   measurement carries its status code and an expected magnitude.
8. A metric question was answered from its implementation; a data
   transformation was verified inside the engine, not through text.
9. A prose symptom report, a UI cause-attribution, or a user premise about
   their own data was treated as a claim to check — not answered straight.
   "Why does X change the layout" and "X fired after I stopped it" were
   measured against a reproduction, not reasoned from source.
10. Each claim in a root-cause finding is tagged read / inferred / measured.
11. Any document cited as evidence (not spec) was checked for independent
    provenance — our own prior conclusions don't corroborate.
12. Any data-repair verification was taken *after* the preventing fix went
    live, or is reported with the re-corruption window stated.
13. Any count or breakdown I stated came from an aggregate query, not from
    reading printed rows; any claim about a time series' coverage looked at
    the gap distribution; any "reuse X" backlog claim listed the fields X
    drops that the new feature needs.
14. A tuning score was matched at event grain, split by label provenance, and
    judged against a bar written before the sweep; any "users will see" or "this
    push won't deploy" claim was counted against real rows or the real file
    range; present-tense doc claims copied from a dated log were rechecked.
15. A shipped change's out-of-repo inputs were read on prod, and any
    non-code plan step is a backlog item, not a sentence in the plan.

If one is unmet, fix it before delivering, and say what was missed.
