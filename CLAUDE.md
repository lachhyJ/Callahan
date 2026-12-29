# Working in this repo

## Deployment
Deploy is automatic: `.github/workflows/deploy.yml` runs on every push to `main`,
joins the NAS's Tailscale network (`tailscale/github-action@v4`, authenticated via
an OAuth client that mints a short-lived key per run, rather than a long-lived
reusable key that can silently expire), then SSHes into the NAS as the
deploy user using a dedicated key (stored as a repo secret) that's restricted
via a forced `command=` in `authorized_keys` — it can only ever run
`deploy-wrapper.sh`, nothing else, even if the key leaked. That wrapper runs
`deploy.sh`, which does `git fetch && git checkout main && git reset --hard <ref>`
against the NAS checkout (path in `deploy.sh`), rebuilds with
`docker compose -f docker-compose.prod.yml build` then `up -d --no-build` (never
`up --build`, which left stale containers on Compose 2.38), fails if any container
isn't running its freshly tagged image, and otherwise records the deployed
commit SHA to `.deployed_sha` on the NAS. The `git reset` replaces `deploy.sh`
while the old copy is still running, so a change to it takes effect from the
following deploy. Note: `docker-compose.yml` (no `.prod`
suffix) also exists — that's the **local-dev** compose file (see README's "Running
locally with Docker"), not used by the NAS at all; don't confuse the two or "clean
up" the plain one thinking it's dead.

The prod compose file needs an untracked `.env` beside it on the NAS supplying
`PROGRAM_DOCS_HOST_PATH` (see `.env.example`) — the program-PDF host path is a
personal directory kept out of the repo. `git reset --hard` doesn't touch untracked
files, so it survives deploys, but it is **not** created by the deploy: a fresh host
needs it written by hand or `docker compose up` fails at interpolation with an
explicit message. That loud failure is deliberate — the alternative is Docker
creating an empty directory and the Program page silently 404ing.

A new program version also means redoing the watch's field step tables
(`field-plans.json`, beside the program document): follow the checklist in
`docs/program-sync.md`.

**Rollback:** run the `Deploy to NAS` workflow manually from the Actions tab
(`workflow_dispatch`) with a specific commit SHA in the `sha` input; leaving it
blank deploys `origin/main`. `cat .deployed_sha` in the NAS checkout shows what's
currently live.

Live at `callahan.ljlab.online`.

Pushes that touch only `docs/**`, `.claude/**` or `*.md` don't deploy (`paths-ignore`), so the
app's build footer shows the last *code* commit. After any push, say which commit
the footer should now read — the latest commit, or the last non-docs one.
For a push that changes frontend code, also say that the phone only picks it up on
the next resume (the webview reloads itself then if the served bundle differs), and
that while a workout is active it keeps the old bundle until that session ends. The
user should not have to remember either.

After a push to `main` from a worktree, once the deploy is green, fast-forward the
primary checkout (`git pull --ff-only`) before reporting — unless its uncommitted
files overlap the incoming diff, in which case say so. Xcode builds from the primary
checkout, so a native change isn't on the phone until this happens. (Missed twice,
2026-09-05 and 2026-12-02, while it lived only in memory.)

After a push to `main` that changes `watch-app/`, run `scripts/garmin-watch-token/bake-and-build.sh` without
asking, and say the file is in `Desktop/Copy to watch`. The deploy can't build it (the Garmin SDK and
signing key are on the Mac), and copying it to the watch stays manual.

The workflow reads the NAS address and SSH user from repo secrets; third-party actions are pinned to commit SHAs (bump deliberately).

## Concurrent work — Callahan-specific
`~/.claude/rules/concurrent-work.md` carries the worktree-per-thread workflow and the
"worktree by default, ask only to skip it for small changes" rule. Callahan-specific:

- **Merging to `main` *is* the deploy decision** — deploy is automatic on push. Don't
  merge a thread's work until it's actually meant to go live, even if it's finished and
  reviewed. To ship one thread's work while another's is mid-flight on `main`, use the
  rollback `workflow_dispatch` to pin the deploy to a specific commit rather than letting
  the automatic push-deploy carry both.
- Name worktrees `../Callahan-<short-name>`; `git worktree remove` after the branch ships.

## Commit conventions
Commit messages don't need a `Co-Authored-By: Claude` trailer. Claude Code use is
disclosed in the README ("How this was built") rather than per commit. Early commits
(Aug 2026) and a handful of later ones carry the trailer; history isn't rewritten.

## Project docs
Follows the standard 4-file split (`~/.claude/rules/project-workflow.md`). For Callahan
the files live in the personal notes vault, not in this repo — the exact location is in
the machine-level `~/.claude/CLAUDE.md`. When told "update the docs" in a Callahan
session with no other target named, default there, not to repo files (README /
CLAUDE.md / code comments).

"Run the triage runbook" means `triage-runbook.md` in that same vault folder
(`30-projects/callahan/`).

### Public docs in the repo (`docs/`)
`docs/decisions.md` and `docs/architecture.md` are a **curated public mirror**, not a
second source of truth. The vault stays authoritative; the repo carries the subset a
stranger reading the code would benefit from.

- **Write to the vault first, always.** A decision is recorded in the vault's own
  `decisions.md` as it happens, in the existing session-batched format. Nothing changes
  about that cadence.
- **Promote to `docs/decisions.md` without asking** when you're confident an entry clears
  the bar below and adds value. Do it at the same checkpoints as the vault update, and
  name what you added in the report. If it's a 50/50 call (including any doubt about
  whether it's safe to publish), draft the entry, show it, and say which way you lean.
- **The bar is quality, not a quota.** Promote an entry only if all three hold: it turns
  on a **real tradeoff** with a non-obvious answer; it's **legible without the session**
  around it; and it involves no NAS paths, LAN IPs, host accounts, secret names, token
  file locations, or personal-vault references. Most vault entries fail at least one — a
  shipped-a-thing entry ("calendar shape-coding shipped for Ultimate only") is a vault
  entry, not a public one. Some months that's four promotions, some months zero; don't
  manufacture one to keep the file moving, and don't withhold a good one to keep it
  small. A reviewer forms an impression from the *median* entry, so dilution costs more
  than absence.
- **Progress is shown by git history and the dates already on the entries, not by the
  file growing.** But a file whose newest entry is a year old reads as abandoned — if a
  genuinely interesting decision goes unpromoted for months, that's a miss, not
  restraint.
- **The repo file is topic-grouped, the vault file is date-grouped.** A promoted entry
  goes under the matching `##` topic heading (Stack and architecture, Data modelling and
  storage, Measuring a sport from GPS, Metric design, Security and auth, Testing and
  verification, Deployment and operations, The Garmin watch, Interface and interaction,
  The native iOS wrap) — never appended as a new dated section. Add a new topic heading only if an entry genuinely fits none.
- **Rewrite, don't copy.** Public entries are second person / first person singular ("I"),
  never "Lachlan"; carry no `[[wikilinks]]`; drop the `**Decision:** / **Reason:** /
  **How to apply:**` label scaffolding in favour of prose with a bolded date opener; and
  add the one sentence of context the vault version assumes. A straight paste is the
  failure mode to avoid.
- **When a promoted decision is later reversed or superseded, update the repo entry too** —
  a stale public rationale is worse than an absent one. Check `docs/decisions.md` for a
  matching entry whenever you write a superseding one to the vault.
- **`docs/architecture.md` changes only on structural change** — a new container, a new
  backend service worth naming, a data-model shape change, a new client. Not on feature
  work. **Check this at every doc-update pass**, and update the file if one of those
  changed.
- Neither public doc needs confirming before it's written. Pushing still follows the
  normal ask.

Do **not** write Callahan project memory into this Claude Code session's own memory
files — the vault is the durable, cross-session home for it. (Recurring lesson in Aug
2026; see the vault's `decisions.md`.)

## Where to check UI changes
- **Iterate in the browser** at 440x956.
- **Also check in the iOS Simulator** (`scripts/sim-env/`) before handover if the change
  touches any of:
  - text inputs or the keyboard
  - safe areas, fixed or sticky bars, sheets or scrolling
  - gestures, rotation, audio or haptics
  - native code, Capacitor plugins or widgets
  - a new screen or a major layout change
- **The browser is enough** for copy, colour, spacing inside an existing component, and
  chart or data changes.
- **A change on the simulator list goes in a worktree**, even if it's small.
- **If the simulator can't run** (not on the Mac, or ports in use), say "not checked in the
  simulator" in the handover.
- **The handover names what was checked where.**

## Testing phone + watch changes in the simulators
**Before testing any change to `watch-app/`, `WatchLink.swift`, `RestTimerStore` or the
rest-timer API, read `scripts/sim-env/README.md`** and use its scripts (`up.sh`,
`ios.sh`, `watch.sh run`, `down.sh`) instead of improvising a setup. They wire a local
backend, the iOS simulator app and the Garmin watch simulator together, with the stubs
needed because the CIQ simulator can't reach a phone. The README lists what is real
versus stubbed and the macOS dialogs that freeze the watch simulator. Worktrees only;
the primary checkout builds the real phone app.

## Running locally
See README's "Running locally with Docker". `.claude/launch.json` has the dev-server
entry for the browser-preview tools.
