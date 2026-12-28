import { isTimeSet, unusedPreviousSet } from './activeWorkout'
import { KG_PER_LB, getAvailableDumbbells, getEquipmentType } from './plateCalc'
import { formatLoggedSet } from './utils/format'
import { warmupRamp } from './utils/warmupRamp'

// The set rows of a workout in progress: building them, and reading things off them.

export const SET_TYPE_OPTIONS = ['Warmup', 'Normal', 'Failure', 'Drop']

export function lbToKgRoundedDown(lb) {
  return Math.floor(lb * KG_PER_LB * 2) / 2
}

export function kgToLbDisplay(weightKg) {
  if (weightKg === '' || weightKg === null || weightKg === undefined) return ''
  return String(Math.round((Number(weightKg) / KG_PER_LB) * 10) / 10)
}

// Warmup rows are prepended before the working rows, always in addition to
// targetSets rather than replacing part of it — setOrder runs continuously
// across both so it lines up with how sets are actually logged and matched
// against next time's previousSets. 0-based, matching what the API returns
// and what both history views assume (`Set {setOrder + 1}`).
//
// Warmup weight/reps come from a ramp off the first working row's weight
// (`ramp` is a (workingKg, count) => [{weightKg, reps}] function) rather than
// last session's warm-up, which goes stale as the working weight climbs.
function buildInitialSets(targetSets, previousSets, warmupSets = 0, timeBased = false, targetDurationSeconds = null, ramp = null) {
  const previousByOrder = new Map(previousSets.map((p) => [p.setOrder, p]))
  const rowAt = (setOrder, defaultType) => {
    const previous = previousByOrder.get(setOrder) ?? null
    // Warmup slots are structural (driven by warmupSets, not by what got
    // logged), so they always stay 'Warmup'. Working slots inherit last
    // session's own set type (Failure/Drop/Normal) when there's a previous
    // set at this order, rather than resetting every working set to
    // 'Normal' and losing what kind of set it actually was.
    const type = defaultType === 'Warmup' || !previous || !SET_TYPE_OPTIONS.includes(previous.setType)
      ? defaultType
      : previous.setType
    return {
      setOrder,
      reps: !timeBased && previous ? String(previous.reps) : '',
      weightKg: !timeBased && previous ? String(previous.weightKg) : '',
      // Prefer last session's hold, then the program prescription, so the
      // field lands pre-filled and the countdown has a length to run.
      durationSeconds: timeBased
        ? String(previous?.durationSeconds ?? targetDurationSeconds ?? '')
        : '',
      previous,
      // False for anything the app put there itself (last session's value,
      // or nothing at all) — flips true the moment the athlete types over
      // it, or when the first working set's weight cascades down into it
      // (see handleWeightBlur). Drives the grey "not yet confirmed" styling
      // and, more importantly, which sets a cascade is allowed to overwrite.
      weightIsUserEntered: false,
      completed: false,
      type,
    }
  }
  const workingRows = Array.from({ length: targetSets }, (_, i) => rowAt(warmupSets + i, 'Normal'))
  const suggested = !timeBased && ramp ? ramp(workingRows.find((r) => r.type !== 'Warmup')?.weightKg, warmupSets) : []
  const warmupRows = Array.from({ length: warmupSets }, (_, i) => {
    const row = rowAt(i, 'Warmup')
    const s = suggested[i]
    return s ? { ...row, weightKg: String(s.weightKg), reps: String(s.reps) } : row
  })
  return [...warmupRows, ...workingRows]
}

// A set added with "+ Add set". If it brings back one deleted earlier, it
// picks up that set's Previous and prefill (grey, like the originals); a set
// beyond what last session had starts blank.
//
// `warmupSlot` (from takeRemovedWarmup) makes it a warm-up instead, carrying the
// deleted warm-up's Previous.
export function blankSetRow(ex, warmupSlot = null) {
  const previous = warmupSlot ? warmupSlot.previous : unusedPreviousSet(ex.previousSets, ex.sets)
  const type = warmupSlot
    ? 'Warmup'
    : previous && SET_TYPE_OPTIONS.includes(previous.setType) ? previous.setType : 'Normal'
  return {
    setOrder: ex.sets.length,
    reps: !ex.isTimeBased && previous ? String(previous.reps) : '',
    weightKg: !ex.isTimeBased && previous ? String(previous.weightKg) : '',
    durationSeconds: ex.isTimeBased ? String(previous?.durationSeconds ?? ex.targetDurationSeconds ?? '') : '',
    previous,
    weightIsUserEntered: false,
    completed: false,
    type,
  }
}

// Warm-ups re-ramp off the first working row: grey untouched rows follow, typed
// or ticked ones stay. Shared by a set-type change and a set move, both of which
// can change which row is the first working one or how many warm-ups there are.
export function reRampWarmups(ex, sets) {
  const warmupCount = sets.filter((s) => s.type === 'Warmup').length
  const working = sets.find((s) => s.type !== 'Warmup')
  const ramp = rampFnFor(ex)(working?.weightKg, warmupCount)
  if (ramp.length === 0) return { ...ex, sets }
  let w = -1
  return {
    ...ex,
    sets: sets.map((s) => {
      if (s.type !== 'Warmup') return s
      const r = ramp[++w]
      return !r || s.completed || s.weightIsUserEntered
        ? s
        : { ...s, weightKg: String(r.weightKg), reps: String(r.reps) }
    }),
  }
}

export function exerciseFromStart(ex) {
  return {
    exerciseId: ex.exerciseId,
    exerciseName: ex.exerciseName,
    exerciseShortName: ex.shortName ?? null,
    targetReps: ex.targetReps,
    restSeconds: ex.restSeconds,
    tempo: ex.tempo,
    primaryMuscle: ex.primaryMuscle,
    isAssisted: ex.isAssisted,
    isTimeBased: ex.isTimeBased ?? false,
    isPerSide: ex.isPerSide ?? false,
    isBodyweight: ex.isBodyweight ?? false,
    perSideDelaySeconds: ex.perSideDelaySeconds ?? 8,
    targetDurationSeconds: ex.targetDurationSeconds ?? null,
    workoutTemplateExerciseId: ex.workoutTemplateExerciseId ?? null,
    targetSets: ex.targetSets,
    keepInTaper: ex.keepInTaper ?? false,
    cue: ex.cue ?? '',
    // Runs straight into the next card as a superset — set from Rearrange mode.
    // Ad-hoc / finisher additions have no template slot and never carry it.
    supersetWithNext: ex.supersetWithNext ?? false,
    // The whole group's rest duration, meaningful only on a group's first
    // slot. Null means "use the app default" — see groupRestSeconds.
    supersetRestSeconds: ex.supersetRestSeconds ?? null,
    readyToProgress: ex.readyToProgress ?? false,
    // Whether the badge was up when the exercise loaded: if a heavier set
    // clears readyToProgress mid-session its slot stays (invisible), so the
    // title doesn't unwrap and shift every row up under the next tap.
    readyAtStart: ex.readyToProgress ?? false,
    notes: '',
    // Kept so a set deleted by mistake can come back with its Previous/prefill.
    previousSets: ex.previousSets ?? [],
    sets: buildInitialSets(
      initialWorkingSetCount(ex),
      ex.previousSets,
      ex.warmupSets ?? 0,
      ex.isTimeBased ?? false,
      ex.targetDurationSeconds ?? null,
      rampFnFor(ex),
    ),
  }
}

// The warm-up ramp for an exercise, snapped to the equipment it's loaded on.
export function rampFnFor(ex) {
  const type = getEquipmentType(ex.exerciseId, ex.exerciseName)
  return (workingKg, count) => warmupRamp(workingKg, count, type, getAvailableDumbbells())
}

// How many working-set rows to start with: last session's count if the
// athlete logged more than the template prescribes (e.g. they added a set
// mid-session), otherwise the template's own count. Mirrors the precedent
// addAdHocExercise already sets for ad-hoc/catalog exercises
// (`previousSets.length || 1`) — a one-off default, not a permanent bump to
// the template. `ex.targetSets` itself is left untouched so taperSetSuggestion
// still scales off the real program target, not whatever the athlete did.
function initialWorkingSetCount(ex) {
  const warmupSets = ex.warmupSets ?? 0
  const previousWorkingSets = (ex.previousSets ?? []).filter((p) => p.setOrder >= warmupSets).length
  return Math.max(ex.targetSets, previousWorkingSets)
}

// Suggested sets during a taper, scaled off the exercise's real program target
// (not the current row count, which the athlete may already have edited) —
// informational only, doesn't change what's rendered. A slot flagged keepInTaper
// (main lifts and jumps) uses the taper's keepPct, everything else its
// accessoryPct, where 0 means skip it today (a Nationals taper cuts accessories).
// An exercise restored from a session saved before the flag existed has no
// keepInTaper at all; it falls back to the week's overall target rather than
// telling a main lift to skip. Returns 0 for skip, null for no hint. Skipped for
// game day (rest/activation, not a scaled-down lifting day) and for exercises
// with no program target (custom/finisher additions).
function taperSetSuggestion(ex, taper) {
  if (!ex.workoutTemplateExerciseId || !ex.targetSets) return null
  if (!taper || taper.gymTargetPct === null || taper.gymTargetPct === undefined) return null
  if (taper.phase === 'game_day') return null
  const pct = ex.keepInTaper === undefined
    ? taper.gymTargetPct
    : ex.keepInTaper ? taper.keepPct ?? taper.gymTargetPct : taper.accessoryPct ?? taper.gymTargetPct
  if (pct === 0) return 0
  return Math.max(1, Math.round(ex.targetSets * pct))
}

export function taperSetHint(ex, taper) {
  const sets = taperSetSuggestion(ex, taper)
  if (sets === null) return null
  if (sets === 0) return 'Taper: skip this one today'
  if (sets >= ex.targetSets) return `Taper: keep all ${ex.targetSets} sets, same load`
  return `Taper: try ~${sets} sets today`
}

// Weight still sitting on the bar/machine right now, for the plate
// calculator's add/remove-from-here mode: the last *completed* set before
// this one on the same exercise, since that's the plate load the athlete
// hasn't touched yet. Skipped sets or ones still mid-entry don't count —
// only a logged set means the plates were actually racked at that weight.
export function lastCompletedWeightKg(sets, setIdx) {
  for (let i = setIdx - 1; i >= 0; i--) {
    const s = sets[i]
    if (s.completed && s.weightKg !== '' && s.weightKg !== null && s.weightKg !== undefined) {
      return Number(s.weightKg)
    }
  }
  return null
}

// Target weights for every set after this one on the same exercise, in
// order, for the plate calculator's whole-exercise plan — skips sets with
// no weight entered yet (nothing to plan against) rather than dropping the
// chain at the first gap, since a later set further down the table can
// perfectly well already have a value (auto-filled or user-entered) while
// one in between is still blank.
export function upcomingWeightsKg(sets, setIdx) {
  return sets
    .slice(setIdx + 1)
    .map((s) => (s.weightKg !== '' && s.weightKg !== null && s.weightKg !== undefined ? Number(s.weightKg) : null))
    .filter((kg) => kg !== null && !Number.isNaN(kg))
}

export function completedSetsFor(ex) {
  return ex.sets.filter((s) => s.completed && (s.reps !== '' || isTimeSet(s)))
}

// The logged sets on one exercise, spelled out for a confirmation sheet.
// "3 sets will be deleted" is abstract; "60kg × 8 · 85kg × 8 · 85kg × 8" is the
// thing you are actually about to lose.
export function loggedSummary(ex) {
  const done = completedSetsFor(ex)
  if (done.length === 0) return null
  const suffix = ex.isTimeBased && ex.isPerSide ? ' (per side)' : ''
  return done.map((s) => formatLoggedSet(s, { isBodyweight: ex.isBodyweight })).join(' · ') + suffix
}

// Planned sets never marked done — flagged on the finish screen so it's not
// easy to walk away from a preset session having silently missed a set.
export function missedSetGaps(exercises) {
  return exercises
    .map((ex) => ({ name: ex.exerciseName, missing: ex.sets.length - completedSetsFor(ex).length }))
    .filter((g) => g.missing > 0)
}
