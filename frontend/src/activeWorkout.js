import { createPersistedSlot } from './persistedSlot'
import { setSlotFields } from './utils/setSlot'

// The in-progress workout, so closing the tab or wandering off to the
// dashboard mid-session doesn't lose it. Keyed by templateId ('custom' for a
// template-less session), which is what the resume links interpolate back
// into a URL.
const slot = createPersistedSlot('callahan_active_workout', 'callahan-active-workout-changed')

export const saveActiveWorkout = slot.save
export const loadActiveWorkout = slot.load
export const clearActiveWorkout = slot.clear
export const onActiveWorkoutChange = slot.onChange

// Only one workout is kept, so opening a second would replace an unfinished one.
// Gives the path of the unfinished workout when `templateId` (the route's, absent
// for an empty workout) is a different one, else null.
export function unfinishedElsewhere(templateId, saved = slot.load()) {
  if (saved?.templateId == null) return null
  const opening = templateId === undefined ? 'custom' : Number(templateId)
  return saved.templateId === opening ? null : `/workout/${saved.templateId}`
}

// A session's start time only ever moves earlier, never later.
//
// The page seeds its `startedAt` from here rather than from `new Date()`, and
// re-checks against the slot on every persist. Defensive: a start time that
// drifts forward silently shortens the recorded session, and nothing surfaces
// that except the header clock. No path is known to do it today — this is here
// so one cannot appear unnoticed.
//
// Tolerates a slot written by an older build (no `startedAt`) and a corrupted
// value, both of which would otherwise yield an Invalid Date that throws out of
// the persist effect on `.toISOString()`. Note `new Date(null)` is the epoch,
// which is *valid* — so emptiness needs its own check, not just a NaN guard.
export function restoreStartedAt(sessionKey, fallback = new Date()) {
  const saved = slot.load()
  if (!saved || saved.templateId !== sessionKey || !saved.startedAt) return fallback
  const restored = new Date(saved.startedAt)
  return Number.isNaN(restored.getTime()) ? fallback : restored
}

// A logged set on a time-based exercise: held for `durationSeconds`, never
// counted in reps. A non-empty `durationSeconds` is the marker every reader
// keys off, mirroring the backend's `DurationSeconds != null`.
export function isTimeSet(s) {
  return s.durationSeconds !== '' && s.durationSeconds != null
}

// How a set's load reads to the watch and Live Activity. A timed hold has no
// weight or reps — only a duration — so it is carried as a pre-formatted
// `holdLabel` ("30s" / "30s/side"), which the consumers show in the slot
// weight x reps would otherwise fill. Falls back to the exercise's target
// duration when the set itself has none typed yet.
function holdLabelFor(ex, set) {
  if (!ex.isTimeBased || !set) return ''
  const seconds = Number(set.durationSeconds) || Number(ex.targetDurationSeconds) || 0
  if (seconds <= 0) return ''
  return `${seconds}s${ex.isPerSide ? '/side' : ''}`
}

// The earlier of the candidate and whatever is already banked for this session.
export function earliestStartedAt(sessionKey, candidate) {
  const banked = restoreStartedAt(sessionKey, candidate)
  return banked.getTime() < candidate.getTime() ? banked : candidate
}

// Manual set reordering. A set row is two things: the slot it sits in (its
// number, last session's Previous for that number, the grey auto-fill that
// comes from it) and what the athlete put into it (typed weight/reps/hold, the
// set type). Moving a set moves only the second part; each slot reverts to its
// own grey default when a typed value leaves it. Two untouched rows have
// nothing to swap, so there is nothing to move. Ticked rows never move and
// nothing moves past one, and warm-ups stay above working sets.
const touched = (s) => !!(s.weightIsUserEntered || s.repsIsUserEntered || s.durationIsUserEntered)

// A row as the screen names it: warm-ups are marked apart and take no number
// from the working sets.
export function setRowName(sets, setIdx) {
  const warmup = sets[setIdx].type === 'Warmup'
  const number = sets.slice(0, setIdx + 1).filter((s) => (s.type === 'Warmup') === warmup).length
  return `${warmup ? 'warm-up set' : 'set'} ${number}`
}

export function canMoveSetRow(sets, idx, dir) {
  const to = idx + dir
  if (to < 0 || to >= sets.length) return false
  const a = sets[idx]
  const b = sets[to]
  if (a.completed || b.completed) return false
  if ((a.type === 'Warmup') !== (b.type === 'Warmup')) return false
  return touched(a) || touched(b) || a.type !== b.type
}

export function moveSetRow(sets, idx, dir, { timeBased = false, targetDurationSeconds = null } = {}) {
  if (!canMoveSetRow(sets, idx, dir)) return sets
  const to = idx + dir
  const slotDefaults = (slot) => ({
    weightKg: !timeBased && slot.previous ? String(slot.previous.weightKg) : '',
    reps: !timeBased && slot.previous ? String(slot.previous.reps) : '',
    durationSeconds: timeBased ? String(slot.previous?.durationSeconds ?? targetDurationSeconds ?? '') : '',
  })
  // `slot` keeps its own position-bound fields; `from` supplies what was typed.
  const fill = (slot, from) => {
    const d = slotDefaults(slot)
    return {
      ...slot,
      type: from.type,
      weightKg: from.weightIsUserEntered ? from.weightKg : d.weightKg,
      weightIsUserEntered: !!from.weightIsUserEntered,
      reps: from.repsIsUserEntered ? from.reps : d.reps,
      repsIsUserEntered: !!from.repsIsUserEntered,
      durationSeconds: from.durationIsUserEntered ? from.durationSeconds : d.durationSeconds,
      durationIsUserEntered: !!from.durationIsUserEntered,
    }
  }
  const next = sets.slice()
  next[idx] = fill(sets[idx], sets[to])
  next[to] = fill(sets[to], sets[idx])
  return next
}

// A deleted warm-up is remembered as its position inside the warm-up block plus
// its Previous, so `+ Add set` can bring it back as a warm-up in that slot.
// A working set leaves the list as it was. `removed` is the exercise's list so far.
export function rememberRemovedWarmup(removed, sets, setIdx) {
  const row = sets[setIdx]
  if (!row || row.type !== 'Warmup') return removed ?? []
  const at = sets.slice(0, setIdx).filter((s) => s.type === 'Warmup').length
  return [...(removed ?? []), { at, previous: row.previous ?? null }]
}

// The earliest-slot deleted warm-up first - the same rule working sets follow
// (unusedPreviousSet takes the lowest setOrder), and warm-ups sit above them.
export function takeRemovedWarmup(removed) {
  if (!removed?.length) return null
  const slot = removed.reduce((a, b) => (b.at < a.at ? b : a))
  const i = removed.indexOf(slot)
  return { slot, rest: [...removed.slice(0, i), ...removed.slice(i + 1)] }
}

// Index to put a restored warm-up at: its old slot, clamped to the end of the
// warm-up block so warm-ups stay contiguous at the top (nextSetNumber <=
// warmupSets is how every surface tells a warm-up from a working set).
export function warmupInsertIndex(sets, slot) {
  const warmups = sets.filter((s) => s.type === 'Warmup').length
  return Math.min(slot.at, warmups)
}

// Where a set re-added after a deletion belongs: ahead of the first working row
// that has no Previous or a later one, so its label and its Previous match again.
// Warm-ups are skipped here; a deleted warm-up comes back via takeRemovedWarmup.
export function insertIndexForPrevious(sets, previous) {
  const firstWorking = sets.findIndex((s) => s.type !== 'Warmup')
  if (!previous || firstWorking === -1) return sets.length
  for (let i = firstWorking; i < sets.length; i++) {
    const p = sets[i].previous
    if (!p || p.setOrder > previous.setOrder) return i
  }
  return sets.length
}

// How long after a pointer-handled tap its follow-up click may still arrive.
// iOS coalesces the clicks of a fast run of taps and delivers them late — after
// a later tap's pointer-up — so the click for set 3 can land after set 2 has
// been pointer-handled. Dedupe has to be per button and counted, not a single
// "last handled" slot, or that late click reads as a fresh tap and ticks the
// set again (the 2026-10-07 phantom ticks: `set=3 done via click +3ms` right
// after `set=2 UNDO via pointer`).
export const CLICK_DEDUPE_MS = 1500

export function noteTapHandledByPointer(pending, key, now) {
  const entry = pending[key]
  if (entry && now - entry.at < CLICK_DEDUPE_MS) {
    entry.n += 1
    entry.at = now
  } else {
    pending[key] = { n: 1, at: now }
  }
}

// True when this click is the follow-up to a tap already handled by pointer-up
// (and so should be dropped); consumes one pending click for the button.
export function consumeClickAfterPointerTap(pending, key, now) {
  const entry = pending[key]
  if (!entry || entry.n <= 0 || now - entry.at >= CLICK_DEDUPE_MS) return false
  entry.n -= 1
  return true
}

// The lowest-ordered working set from last session that no current row is
// showing — what a re-added set should pick up after one was deleted. A middle
// deletion renumbers the rows but each keeps its own `previous`, so matching by
// "next setOrder" would hand the new row a duplicate of the last one's. Null
// when every working set is already on screen (a genuinely extra set).
export function unusedPreviousSet(previousSets, sets) {
  const used = new Set(sets.map((s) => s.previous?.setOrder).filter((o) => o != null))
  return (
    (previousSets ?? [])
      .filter((p) => p.setType !== 'Warmup' && !used.has(p.setOrder))
      .sort((a, b) => a.setOrder - b.setOrder)[0] ?? null
  )
}

const isWarmupSet = (s) => s?.type === 'Warmup'

// Whether an exercise gets the manual "Breather" button: per-side work, where the
// pause between legs is the point. Timed holds have their own per-side gap, so
// they are left out. "Per side" is read from the flag, a target like "8/leg" or
// "12/side", or a "Single Leg" name (a single-leg calf raise is prescribed "12").
export function showsBreather(ex) {
  if (!ex || ex.isTimeBased) return false
  return !!ex.isPerSide
    || /\/\s*(leg|side|arm)\b/i.test(String(ex.targetReps ?? ''))
    || /^single[- ]leg\b/i.test(ex.exerciseName ?? '')
}

// The line explaining grey (auto-filled) weights: 'shown' while one is still
// waiting to be ticked, 'spent' once all are, null if there never was one.
// 'spent' is hidden but keeps its place, so ticking the last one moves nothing.
export function autofillHint(sets) {
  const grey = sets.filter((s) => !s.weightIsUserEntered && s.weightKg !== '')
  if (grey.length === 0) return null
  return grey.some((s) => !s.completed) ? 'shown' : 'spent'
}

// How many of an exercise's rows are warmups. They sit contiguously at the top
// of the table (see setType in ActiveWorkoutPage), so the overall set number
// alone says whether a set is a warmup: n <= warmupSets. Sent alongside
// nextSetNumber/totalSets so every surface can show "W1/2" then "Set 1/4"
// without the native card's number-advancing logic needing to know.
function warmupCount(ex) {
  return ex.sets.filter((s) => s.type === 'Warmup').length
}

// What the Live Activity should describe when no rest is running: the first
// exercise that still has an unticked set. Keeps the card meaningful for the
// whole session rather than only in the gap after a set. `fromIdx` starts the
// scan partway down the list.
//
// There's no "just ticked this" anchor available here (this is an ambient
// snapshot — synced on load, or after Skip), so a superset group resolves via
// groupMemberDueNext rather than nextIncompleteInGroup: whichever member has
// completed the fewest sets so far is the one whose turn is next in the
// round-robin, which only holds because sets are always ticked in order.
export function nextSetDescriptor(exercises, fromIdx = 0, withFollowing = true) {
  if (!exercises) return null
  const due = ambientTarget(exercises, Math.max(0, fromIdx))
  if (due) {
    const { i: ti, j } = due
    const [groupStart, groupEnd] = supersetGroupBounds(exercises, ti)
    const ex = exercises[ti]
    return {
      exerciseName: ex.exerciseName,
      exerciseShortName: ex.exerciseShortName,
      targetReps: ex.targetReps,
      targetWeightKg: ex.sets[j].weightKg,
      isBodyweight: ex.isBodyweight ?? false,
      enteredReps: ex.sets[j].reps,
      holdLabel: holdLabelFor(ex, ex.sets[j]),
      nextSetNumber: j + 1,
      totalSets: ex.sets.length,
      warmupSets: warmupCount(ex),
      // Per-side work: the watch offers a breather on it (see showsBreather).
      canBreather: showsBreather(ex),
      restSeconds: groupRestSeconds(exercises, groupStart, groupEnd, ti),
      // Whether ticking *this* set should fire a rest at all — the lock-screen
      // card needs this to make the same call the checkbox does in
      // armRestAfterSet, since it cannot call back into JS to ask.
      isLastInSuperset: !suppressesRest(exercises, ti),
      following: withFollowing ? followingDescriptor(exercises, ti, j) : null,
    }
  }
  return null
}

function withTicked(exercises, ti, j) {
  return exercises.map((e, idx) =>
    idx !== ti ? e : { ...e, sets: e.sets.map((s, k) => (k === j ? { ...s, completed: true } : s)) }
  )
}

// What the lock-screen card should read once its own last set of an exercise
// is ticked. The card can only count set numbers up; it cannot look ahead into
// the workout, so without this it says "Last set done" straight through the
// rest that follows. Null unless (ti, j) is that exercise's last remaining set;
// `{ workoutDone: true }` when nothing at all is left after it. Built by
// ticking a copy and asking what the ambient card would then describe — the same
// answer the app reaches on its next sync, so the card doesn't jump when the
// webview wakes.
function followingDescriptor(exercises, ti, j) {
  const ex = exercises[ti]
  if (ex.sets.some((s, k) => k !== j && !s.completed)) return null
  const ticked = withTicked(exercises, ti, j)
  // Nothing left after it: say so, and let the caller supply the label (only the
  // page knows whether a finisher has been added — "Finisher?" vs "Finished").
  return nextSetDescriptor(ticked, 0, false) ?? { workoutDone: true }
}

// The sets that will be the card's slot after each of the next ticks, in order:
// what nextSetDescriptor would say after ticking the one before. The lock-screen
// button cannot look into the workout, so a tick that starts no rest (a non-last
// superset member) would otherwise leave it pointing at the same exercise's next
// set instead of whoever's turn is next. Native steps through this list instead.
// Ends in `{ workoutDone: true }` when it reaches the end of the session; shorter
// than `count` is fine, native falls back to its own advance when it runs out.
// Same "sets are ticked in order" assumption as the rest of this module.
export function upcomingDescriptors(exercises, count = Infinity) {
  const out = []
  let current = exercises
  while (current && out.length < count) {
    const due = ambientTarget(current, 0)
    if (!due) break
    current = withTicked(current, due.i, due.j)
    out.push(nextSetDescriptor(current, 0, false) ?? { workoutDone: true })
    if (out[out.length - 1].workoutDone) break
  }
  return out
}

// The rest duration for a set inside superset group [groupStart, groupEnd]:
// the group's own configured rest (supersetRestSeconds, stored on its first
// member) while more than one member still has work — one shared config for
// the whole rotation, not any individual exercise's own field. Once the
// rotation is down to a single member with work left, that exercise's own
// restSeconds takes over instead, since the group timer no longer means
// anything once there's nobody left to rotate to.
//
// Two earlier versions of this got it wrong: always using the first
// member's own restSeconds (breaks as soon as the group's real config
// differs from that field's purpose) and "ownership shifts to whichever
// member is furthest behind" (conflated the group's rest with an
// individual exercise's, so a group of >1 active members still ended up
// borrowing one specific member's own field). A dedicated group-level field
// removes the ambiguity entirely. Outside a group (groupStart === groupEnd)
// the exercise's own restSeconds applies, as for any standalone exercise.
function groupRestSeconds(exercises, groupStart, groupEnd, exIdx) {
  if (groupEnd === groupStart) return exercises[exIdx].restSeconds || 90
  const solo = soleActiveGroupMember(exercises, groupStart, groupEnd)
  if (solo != null) return exercises[solo].restSeconds || 90
  return exercises[groupStart].supersetRestSeconds || 90
}

// The single group member still with incomplete sets, or null if more than
// one (or none) still have work. "More than one active" is exactly when the
// group's shared rest config applies instead of any one member's own.
function soleActiveGroupMember(exercises, groupStart, groupEnd) {
  let solo = null
  for (let i = groupStart; i <= groupEnd; i++) {
    if (!exercises[i].sets.some((s) => !s.completed)) continue
    if (solo != null) return null // a second active member — not solo
    solo = i
  }
  return solo
}

// Whether exIdx's own restSeconds field is the one actually read right now —
// true for a lone exercise, or for a superset member once it's the sole
// remaining active member of its group (see groupRestSeconds); false
// whenever the group's shared supersetRestSeconds governs instead. This
// shifts as a round-robin progresses through uneven set counts, unlike
// suppressesRest, which answers a different, per-tick question ("would
// completing my next set fire a rest at all"). Used to decide which
// rest-seconds fields the UI should show as editable.
export function isSupersetRestOwner(exercises, exIdx) {
  const [groupStart, groupEnd] = supersetGroupBounds(exercises, exIdx)
  if (groupEnd === groupStart) return true
  return soleActiveGroupMember(exercises, groupStart, groupEnd) === exIdx
}

// Whether exIdx is the group member whose supersetRestSeconds field is the
// group's shared config — always the group's first member, a fixed fact
// about position (never shifts, unlike isSupersetRestOwner). Used to decide
// which single card shows the group-level rest control.
export function isSupersetGroupConfigOwner(exercises, exIdx) {
  const [groupStart, groupEnd] = supersetGroupBounds(exercises, exIdx)
  return groupEnd > groupStart && groupStart === exIdx
}

// Whether the group's shared supersetRestSeconds currently governs (more
// than one member still has work) rather than some individual member's own
// restSeconds having taken over. Used to dim the group-level rest control
// once the rotation is down to its last active member.
export function isSupersetGroupRestActive(exercises, exIdx) {
  const [groupStart, groupEnd] = supersetGroupBounds(exercises, exIdx)
  if (groupEnd === groupStart) return false
  return soleActiveGroupMember(exercises, groupStart, groupEnd) == null
}

// Within [groupStart, groupEnd], the member due next in a round-robin
// rotation when there's no specific "just ticked" exercise to cycle forward
// from: whichever member still has work left with the fewest sets completed
// so far, ties broken by group order. See nextIncompleteInGroup for the
// anchored version, used right after a tick.
function groupMemberDueNext(exercises, groupStart, groupEnd) {
  let best = null
  for (let i = groupStart; i <= groupEnd; i++) {
    const sets = exercises[i].sets
    const j = sets.findIndex((s) => !s.completed)
    if (j === -1) continue
    // A member with a warm-up still to do goes first, in group order; after
    // that the round is how many *working* sets each has done, so warm-ups
    // never shift which working set pairs with which.
    const rank = isWarmupSet(sets[j]) ? -1 : sets.filter((s) => !isWarmupSet(s) && s.completed).length
    if (!best || rank < best.rank) best = { i, j, rank }
  }
  return best && { i: best.i, j: best.j }
}

// The group member whose turn is next, cycling forward from `fromIdx` and
// wrapping within [groupStart, groupEnd] — never rescanning from the group's
// top, which would land back on an earlier member for as long as it has any
// later round left (every round but its last). Used right after ticking a
// set, where `fromIdx` is the exercise just ticked.
export function nextIncompleteInGroup(exercises, groupStart, groupEnd, fromIdx) {
  // A member's warm-ups are its own business: until they are done the turn
  // stays on that exercise rather than rotating to the partner. It also keeps
  // the turn for the first working set after them, unless a partner still has
  // warm-ups of its own to get through.
  const sets = exercises[fromIdx]?.sets ?? []
  const own = sets.findIndex((s) => !s.completed)
  if (own !== -1) {
    if (isWarmupSet(sets[own])) return { i: fromIdx, j: own }
    const justWarmedUp = sets.some(isWarmupSet) && !sets.some((s) => !isWarmupSet(s) && s.completed)
    const partnerWarmingUp = exercises
      .slice(groupStart, groupEnd + 1)
      .some((ex) => ex.sets.some((s) => isWarmupSet(s) && !s.completed))
    if (justWarmedUp && !partnerWarmingUp) return { i: fromIdx, j: own }
  }
  const span = groupEnd - groupStart + 1
  for (let step = 1; step <= span; step++) {
    const i = groupStart + ((fromIdx - groupStart + step) % span)
    const j = exercises[i].sets.findIndex((s) => !s.completed)
    if (j !== -1) return { i, j }
  }
  return null
}

// Which set is due next with nothing just ticked to anchor from: the first
// exercise with work left, resolved through its superset's rotation. This is
// nextSetDescriptor's scan, shared so a card press completes exactly the set
// the card was showing.
function ambientTarget(exercises, fromIdx) {
  for (let i = fromIdx; i < exercises.length; i++) {
    if (exercises[i].sets.every((s) => s.completed)) continue
    const [groupStart, groupEnd] = supersetGroupBounds(exercises, i)
    const target = groupEnd > groupStart ? groupMemberDueNext(exercises, groupStart, groupEnd) : null
    const j = target ? target.j : exercises[i].sets.findIndex((s) => !s.completed)
    return { i: target ? target.i : i, j }
  }
  return null
}

// Which set is due right after ticking one on exIdx — restDescriptorAfterSet's
// targeting: a second (or third...) native completion in the same batch should
// land on whoever's turn is next in rotation, not just the next row of
// whichever exercise happens to sit first in the array.
function targetAfterTick(exercises, exIdx) {
  const [groupStart, groupEnd] = supersetGroupBounds(exercises, exIdx)
  if (groupEnd > groupStart) {
    const next = nextIncompleteInGroup(exercises, groupStart, groupEnd, exIdx)
    if (next) return next
  }
  if (exercises[exIdx].sets.some((s) => !s.completed)) {
    return { i: exIdx, j: exercises[exIdx].sets.findIndex((s) => !s.completed) }
  }
  return ambientTarget(exercises, groupEnd + 1)
}

// Fold sets ticked from the Live Activity into the workout's own state.
//
// The card can only bank a count — it has no access to the set rows — so this
// walks forward from wherever the workout is now, ticking whichever set is
// actually due next in rotation order (not just array order — a mid-superset
// press otherwise lands on the wrong exercise's set, completing member A's
// row ahead of B's turn even when B was due). A set confirmed from a locked
// phone has no typed reps, so the programmed target stands in; that is what
// the athlete was being asked to do and what the card was showing them when
// they pressed it. Sets with neither a typed nor a target rep count are left
// alone rather than saved as a blank.
//
// `times` holds when each press happened (epoch ms, oldest first). It can be
// shorter than `count` when presses were banked by an older native build; the
// times then belong to the newest presses, and the older ones save no time.
export function applyNativeCompletions(exercises, count, times = []) {
  if (!exercises || count <= 0) return null
  const timeOffset = count - times.length
  const next = exercises.map((ex) => ({ ...ex, sets: ex.sets.map((set) => ({ ...set })) }))
  let applied = 0
  let target = ambientTarget(next, 0)
  while (target && applied < count) {
    const ex = next[target.i]
    const set = ex.sets[target.j]
    const reps = set.reps !== '' ? set.reps : (ex.targetReps ?? '')
    if (reps === '' || reps == null) break
    set.reps = String(reps)
    set.completed = true
    const at = times[applied - timeOffset]
    set.completedAt = Number.isFinite(at) ? new Date(at).toISOString() : null
    applied += 1
    target = targetAfterTick(next, target.i)
  }
  return applied > 0 ? { exercises: next, applied } : null
}

// Where the row a hold is counting for sits now, or null once it is gone. Rows
// move, and exercises above them are removed, while a hold runs.
export function findHoldRow(exercises, holdId) {
  if (holdId == null) return null
  for (const [exIdx, ex] of (exercises ?? []).entries()) {
    const setIdx = ex.sets.findIndex((s) => s.holdId === holdId)
    if (setIdx !== -1) return { exIdx, setIdx }
  }
  return null
}

// Advance a hold countdown at a 1s tick. Returns null while time remains on the
// current phase; at zero, one of:
//   { type: 'finish', seconds }            — record the set and start the rest
//   { type: 'advance', beep, holdTimer }   — beep, then keep counting the returned timer
//
// A per-side exercise runs: hold side 1 → (beep) → `gap` phase of
// `delaySeconds` → (beep) → hold side 2 → (beep) → finish. `delaySeconds === 0`
// skips the gap, so side 1 ending goes straight to side 2 with a single beep.
// `ex` is the exercise the timer sits on (read for `isPerSide`); `nowMs` is the
// tick time, passed in so this stays pure.
export function advanceHold(holdTimer, ex, nowMs) {
  if (!holdTimer) return null
  if (Math.round((holdTimer.endsAt - nowMs) / 1000) > 0) return null

  // The next phase is chained from when this one was *due* to end, not from
  // `nowMs`. A locked phone suspends the webview, so this runs late on resume;
  // anchoring on `nowMs` shifted every later beep by however late that was and
  // put JS's timeline out of step with the native beeps armed up front
  // (holdBeepTimes). Chained, a late catch-up simply advances through each
  // phase that has already elapsed.
  const due = holdTimer.endsAt

  if (holdTimer.phase === 'gap') {
    return {
      type: 'advance',
      beep: true,
      holdTimer: { ...holdTimer, phase: 'hold', side: 2, endsAt: due + holdTimer.targetSeconds * 1000 },
    }
  }

  if (ex?.isPerSide && holdTimer.side === 1) {
    const patch = holdTimer.delaySeconds > 0
      ? { phase: 'gap', endsAt: due + holdTimer.delaySeconds * 1000 }
      : { side: 2, endsAt: due + holdTimer.targetSeconds * 1000 }
    return { type: 'advance', beep: true, holdTimer: { ...holdTimer, ...patch } }
  }

  return { type: 'finish', beep: true, seconds: holdTimer.targetSeconds }
}

// Every beep a hold will sound, as absolute ms timestamps, known the moment it
// starts: the end of side 1, the end of the gap (per-side with a delay), and the
// end of the final side. Handed to native up front so the tones sound with the
// phone locked, when the webview that drives advanceHold is suspended. Must
// match advanceHold's phases exactly, or the two would beep over each other.
export function holdBeepTimes(startMs, seconds, { isPerSide = false, delaySeconds = 0 } = {}) {
  const t = seconds * 1000
  const first = startMs + t
  if (!isPerSide) return [first]
  if (delaySeconds > 0) {
    const gapEnd = first + delaySeconds * 1000
    return [first, gapEnd, gapEnd + t]
  }
  return [first, first + t]
}

// [startIdx, endIdx] (inclusive) of the maximal superset run containing exIdx —
// a contiguous span where every member but the last carries `supersetWithNext`.
// A lone exercise returns [exIdx, exIdx]. Adjacency is array order, which is
// session order, so this is all it takes to describe a superset.
export function supersetGroupBounds(exercises, exIdx) {
  let start = exIdx
  while (start > 0 && exercises[start - 1]?.supersetWithNext) start--
  let end = exIdx
  while (exercises[end]?.supersetWithNext) end++
  return [start, end]
}

// "Superset" for a session with one group; "Superset A", "Superset B"… when
// there are several, so back-to-back groups can be told apart. Derived from
// group order at render time, never stored.
export function supersetGroupLabel(exercises, exIdx) {
  const [start] = supersetGroupBounds(exercises, exIdx)
  let groups = 0
  let position = 0
  for (let i = 0; i < exercises.length; i++) {
    const [s, e] = supersetGroupBounds(exercises, i)
    if (s === i && e > s) {
      groups++
      if (s === start) position = groups
    }
  }
  if (groups < 2 || position === 0) return 'Superset'
  return `Superset ${String.fromCharCode(64 + position)}`
}

// Completing set `setIdx` on exIdx should not fire a rest as long as some
// *later* group member still owes that same round — i.e. still has a set at
// that index and hasn't done it yet. Only whoever closes out the round rests,
// standing in for the whole group. Defaults `setIdx` to exIdx's own next
// incomplete set, for callers asking "if this exercise's next set were
// ticked" rather than about one that already was (the per-card UI dimming,
// and nextSetDescriptor's ambient isLastInSuperset both want that shape).
//
// A static "am I flagged as the group's last exercise" check gets this wrong
// once set counts are uneven (e.g. 5+3+3): once the two 3-set members are
// exhausted, the 5-set exercise's own remaining sets (4th, 5th) are the only
// work left in the group, and no later member has an equivalent round left
// to owe — so they need to rest between themselves like a normal exercise,
// rather than suppressing forever just because they aren't the exercise
// flagged as "last". Assumes each exercise's own sets are ticked in order,
// same as the rest of this module (e.g. groupMemberDueNext).
export function suppressesRest(exercises, exIdx, setIdx = exercises[exIdx]?.sets.findIndex((s) => !s.completed)) {
  const sets = exercises[exIdx]?.sets
  if (!sets || setIdx == null || setIdx < 0 || isWarmupSet(sets[setIdx])) return false
  // Warm-ups sit outside the superset's rounds: ticking one rests like a lone
  // exercise, and the round a working set belongs to is its working-set number,
  // so with warm-ups on only one member the partner's first working set still
  // pairs with this one's first.
  const round = sets.slice(0, setIdx).filter((s) => !isWarmupSet(s)).length
  const [, groupEnd] = supersetGroupBounds(exercises, exIdx)
  for (let i = exIdx + 1; i <= groupEnd; i++) {
    const partner = exercises[i].sets.filter((s) => !isWarmupSet(s))[round]
    if (partner && !partner.completed) return true
  }
  return false
}

// The rest descriptor to arm after ticking the set at (exIdx, setIdx), given
// the post-tick `exercises` array. Normally it points at the next set of the
// same exercise. But when the ticked set was that exercise's last remaining
// one, it rolls over to the first still-unticked set anywhere in the session so
// the card shows what's genuinely next rather than a dead "set 4 of 3" line for
// the whole rest. When nothing is left it falls back to the same-exercise
// over-the-end descriptor (nextSetNumber > totalSets), which the native card
// renders as "Last set done".
export function restDescriptorAfterSet(exercises, exIdx, setIdx) {
  const ex = exercises[exIdx]
  // Inside a superset, cycle forward from the exercise just ticked for
  // whoever's turn is next — including wrapping back to this exercise's own
  // next set when it's the only member with work left. An uneven-count group
  // (e.g. 5+3+3) can leave *any* member as the odd one out once the others
  // are exhausted, not only the one flagged as the group's last exercise, so
  // this can't just scan from the group's top the way it used to.
  const [groupStart, groupEnd] = supersetGroupBounds(exercises, exIdx)
  // A warm-up inside a superset rests on the exercise's own rest, not the
  // group's shared round rest, since no partner is waiting on it.
  const restSeconds = groupEnd > groupStart && isWarmupSet(ex.sets[setIdx])
    ? ex.restSeconds || 90
    : groupRestSeconds(exercises, groupStart, groupEnd, exIdx)

  // The set due is the first unticked one, not the row after the one just
  // ticked: a row turned into a Warmup moves above ticked working sets, so the
  // two differ. With nothing left unticked it describes the row past the tick
  // (an over-the-end number, which native reads as "Last set done").
  const due = ex.sets.findIndex((s) => !s.completed)
  const at = due === -1 ? setIdx + 1 : due
  const sameExercise = {
    exerciseName: ex.exerciseName,
    exerciseShortName: ex.exerciseShortName,
    targetReps: ex.targetReps,
    targetWeightKg: ex.sets[at]?.weightKg,
    isBodyweight: ex.isBodyweight ?? false,
    enteredReps: ex.sets[at]?.reps,
    holdLabel: holdLabelFor(ex, ex.sets[at]),
    nextSetNumber: at + 1,
    totalSets: ex.sets.length,
    warmupSets: warmupCount(ex),
    canBreather: showsBreather(ex),
    restSeconds,
    // False for the first working set after a superset member's warm-ups: the
    // partner follows it with no rest.
    isLastInSuperset: !suppressesRest(exercises, exIdx),
  }

  if (groupEnd > groupStart) {
    const next = nextIncompleteInGroup(exercises, groupStart, groupEnd, exIdx)
    if (next) {
      if (next.i === exIdx) return sameExercise
      const nx = exercises[next.i]
      return {
        exerciseName: nx.exerciseName,
        exerciseShortName: nx.exerciseShortName,
        targetReps: nx.targetReps,
        targetWeightKg: nx.sets[next.j].weightKg,
        isBodyweight: nx.isBodyweight ?? false,
        enteredReps: nx.sets[next.j].reps,
        holdLabel: holdLabelFor(nx, nx.sets[next.j]),
        nextSetNumber: next.j + 1,
        totalSets: nx.sets.length,
        warmupSets: warmupCount(nx),
        canBreather: showsBreather(nx),
        restSeconds,
        isLastInSuperset: !suppressesRest(exercises, next.i),
      }
    }
  }

  if (ex.sets.some((s) => !s.completed)) return sameExercise
  // Whole exercise (and, if it was in one, its whole group) is done — move on
  // to whatever's next in session order. Scans from just past the group
  // rather than from the top of the session: an earlier, unrelated exercise
  // with leftover incomplete work (skipped past on the way into this one)
  // shouldn't be resurrected just because this group finished.
  //
  // Nothing left anywhere ahead: sameExercise then describes a set past the
  // end, which native reads as "Last set done". workoutDone says so outright,
  // for surfaces (the watch) that would otherwise show that phantom
  // set's load.
  //
  // The rest still belongs to the exercise just finished: it describes the
  // rest *after* the set that was ticked, so it keeps that exercise's own
  // restSeconds rather than the next exercise's (decided 2026-09-22).
  const upcoming = nextSetDescriptor(exercises, groupEnd + 1)
  // `cardRestSeconds` keeps the upcoming set's own rest for the lock-screen
  // card, which reads it as "the rest that ticking the set I'm pointed at
  // starts" — that is the next exercise's, not the countdown running now.
  return upcoming
    ? { ...upcoming, restSeconds, cardRestSeconds: upcoming.restSeconds }
    : { ...sameExercise, workoutDone: true }
}

// A running rest as the page holds it, from the descriptor of the set it leads to.
export function restFromDescriptor(descriptor, { endAt, totalSeconds, doneLabel = '' }) {
  return {
    endAt,
    totalSeconds,
    timerId: null,
    // What the in-app bars call it when it isn't an ordinary rest.
    restLabel: descriptor.restLabel ?? null,
    exerciseName: descriptor.exerciseName,
    exerciseShortName: descriptor.exerciseShortName ?? null,
    targetReps: descriptor.targetReps,
    // Weight already carried into the set you are about to do, so the Live
    // Activity can read "115 kg x 6" rather than just the rep target.
    targetWeightKg: descriptor.targetWeightKg,
    enteredReps: descriptor.enteredReps,
    holdLabel: descriptor.holdLabel ?? '',
    following: descriptor.following ?? null,
    nextSetNumber: descriptor.nextSetNumber,
    totalSets: descriptor.totalSets,
    warmupSets: descriptor.warmupSets ?? 0,
    canBreather: descriptor.canBreather ?? false,
    restSeconds: totalSeconds,
    cardRestSeconds: descriptor.cardRestSeconds ?? totalSeconds,
    isLastInSuperset: descriptor.isLastInSuperset ?? true,
    isBodyweight: descriptor.isBodyweight ?? false,
    doneLabel,
  }
}

// A breather is a short rest on the set that is due, not a slot of its own. The
// watch and the lock-screen card tick whatever slot they hold, so one made up
// for the breather left them on a set that doesn't exist once it ran out.
export function breatherDescriptor(exercises, exIdx, seconds) {
  const due = nextSetDescriptor(exercises, exIdx) ?? nextSetDescriptor(exercises)
  if (due) return { ...due, restLabel: 'Breather', restSeconds: seconds, cardRestSeconds: due.restSeconds }
  const ex = exercises[exIdx]
  return {
    restLabel: 'Breather',
    exerciseName: ex.exerciseName,
    exerciseShortName: ex.exerciseShortName,
    targetReps: '',
    targetWeightKg: '',
    enteredReps: '',
    restSeconds: seconds,
    workoutDone: true,
  }
}

// The fields describing the set a rest is waiting on, as opposed to the rest
// itself (endAt, totalSeconds, restSeconds, cardRestSeconds, doneLabel).
const REST_SLOT_KEYS = ['nextSetNumber', 'totalSets', 'warmupSets', 'targetWeightKg', 'enteredReps', 'holdLabel', 'targetReps', 'isBodyweight', 'canBreather']

// The running rest with its set fields brought back in line with the workout,
// or null when they already match. The Live Activity card, the rest-over
// notification and the watch all read the copy scheduled when the rest began,
// so an edit to the set it is waiting on (weight, reps, or a type change that
// moved it and changed the warm-up count) has to be pushed into that copy. The
// timing is never touched: the rest's length belongs to the exercise just done.
// A different exercise is another rest, not an edit to this one.
export function refreshedRestSlot(rest, upcoming) {
  if (!rest || !upcoming || upcoming.exerciseName !== rest.exerciseName) return null
  const scheduled = setSlotFields(rest)
  const current = setSlotFields(upcoming)
  const moved = scheduled.targetWeight !== current.targetWeight
    || scheduled.enteredReps !== current.enteredReps
    || scheduled.nextSetNumber !== current.nextSetNumber
    || scheduled.totalSets !== current.totalSets
    || scheduled.warmupSets !== current.warmupSets
    || (rest.holdLabel ?? '') !== (upcoming.holdLabel ?? '')
  if (!moved) return null
  const patch = {}
  for (const key of REST_SLOT_KEYS) patch[key] = upcoming[key]
  return { ...rest, ...patch }
}

// True when the set the workout now points at is no longer the one the watch
// was last told about, for any reason: weight or reps edited after a rest has
// ended, a set un-ticked, a set added or deleted. Unlike refreshedRestSlot this
// counts a different set as drift, because with no rest running the watch's
// only copy is the last slot it was given. Null `shown` means the watch has
// not been told anything this session, which is not drift (it reads idle).
export function watchSlotStale(shown, upcoming) {
  if (!shown || !upcoming) return false
  const a = setSlotFields(shown)
  const b = setSlotFields(upcoming)
  return Object.keys(a).some((key) => a[key] !== b[key]) || (shown.holdLabel ?? '') !== (upcoming.holdLabel ?? '')
}
