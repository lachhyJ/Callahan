import { setRowName } from './activeWorkout'
import { completedSetsFor, loggedSummary } from './workoutRows'
import { formatLoggedSet } from './utils/format'

// One sheet for every destructive action on this screen, described by the
// pending action rather than hardcoded per call site.
//
// Variant tracks the real consequence, not the verb. Dropping a planned row
// you never filled in is a `caution` — "+ Add set" puts it straight back.
// Dropping one you already ticked destroys logged work and gets `danger`,
// same as discarding the session. A dialog that shouts equally at both is a
// dialog you stop reading, which is how an accidental discard happens.
export function confirmSpecFor(confirming, {
  exercises, stats, gapDetail, discardDetail, layoutChanged, discardSession, saveSession, confirmRemoveExercise, confirmRemoveSet,
}) {
  if (!confirming) return null
  if (confirming.kind === 'discard') {
    return {
      variant: 'danger',
      title: 'Discard this workout?',
      body:
        stats.setCount > 0
          ? `${stats.setCount} logged ${stats.setCount === 1 ? 'set' : 'sets'} will be permanently deleted. This cannot be undone.`
          : 'Nothing has been logged yet, so nothing will be lost.',
      detail: discardDetail,
      confirmLabel: 'Discard workout',
      onConfirm: discardSession,
      showKeepLayout: layoutChanged,
    }
  }
  if (confirming.kind === 'gaps') {
    return {
      variant: 'caution',
      title: 'Save with unfinished sets?',
      body: "Some planned sets weren't logged. They'll be left out of the session — nothing already logged is affected.",
      detail: gapDetail,
      confirmLabel: 'Save anyway',
      onConfirm: saveSession,
      showKeepLayout: layoutChanged,
    }
  }
  if (confirming.kind === 'layout') {
    return {
      variant: 'caution',
      title: 'Save this workout?',
      body: 'You rearranged the exercises this session.',
      detail: null,
      confirmLabel: 'Save workout',
      onConfirm: saveSession,
      showKeepLayout: true,
    }
  }
  if (confirming.kind === 'removeExercise') {
    const ex = exercises?.[confirming.exIdx]
    if (!ex) return null
    const done = completedSetsFor(ex).length
    return {
      variant: done > 0 ? 'danger' : 'caution',
      title: `Remove ${ex.exerciseName}?`,
      body:
        done > 0
          ? `${done} logged ${done === 1 ? 'set' : 'sets'} on this exercise will be permanently deleted. This cannot be undone.`
          : 'Nothing has been logged on this exercise yet, so nothing will be lost.',
      detail: done > 0 ? loggedSummary(ex) : null,
      confirmLabel: 'Remove exercise',
      onConfirm: () => confirmRemoveExercise(confirming.exIdx),
    }
  }
  if (confirming.kind === 'removeSet') {
    const ex = exercises?.[confirming.exIdx]
    const set = ex?.sets?.[confirming.setIdx]
    if (!ex || !set) return null
    // Removing the last remaining set takes the whole exercise with it — say
    // so, rather than letting the card vanish as a surprise.
    const lastOne = ex.sets.length === 1
    return {
      variant: set.completed ? 'danger' : 'caution',
      title: `Remove ${setRowName(ex.sets, confirming.setIdx)} of ${ex.exerciseName}?`,
      body: set.completed
        ? `This set is already logged${lastOne ? ', and it is the only one — removing it removes the exercise too' : ''}. This cannot be undone.`
        : lastOne
          ? 'This is the only set, so removing it removes the exercise from the session too.'
          : "This set hasn't been logged — you can add it back with “+ Add set”.",
      detail: set.completed
        ? formatLoggedSet(set, { isBodyweight: ex.isBodyweight, isPerSide: ex.isPerSide })
        : null,
      confirmLabel: 'Remove set',
      onConfirm: () => confirmRemoveSet(confirming.exIdx, confirming.setIdx),
    }
  }
  return null
}
