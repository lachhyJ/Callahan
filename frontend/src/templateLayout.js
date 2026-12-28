// A template's slot order and superset links, as one session arranged them:
// one entry per template-backed exercise, in order.

// Ad-hoc additions have no slot id and are left out: they can't be saved back
// to a template.
export function templateBackedLayout(exercises) {
  return exercises
    .filter((ex) => ex.workoutTemplateExerciseId != null)
    .map((ex, i) => ({
      workoutTemplateExerciseId: ex.workoutTemplateExerciseId,
      exerciseOrder: i,
      supersetWithNext: !!ex.supersetWithNext,
    }))
}

const slotId = (slot) => slot.workoutTemplateExerciseId
const numbered = (slots) => slots.map((s, i) => ({ ...s, exerciseOrder: i }))

// The baseline as it reads with some exercises gone and nothing rearranged. Two
// neighbours are linked if they were in the same superset.
function baselineWithout(baseline, present) {
  let group = 0
  const kept = []
  for (const slot of baseline) {
    if (present.has(slotId(slot))) kept.push({ slot, group })
    if (!slot.supersetWithNext) group += 1
  }
  return numbered(kept.map(({ slot, group: g }, i) => ({ ...slot, supersetWithNext: kept[i + 1]?.group === g })))
}

// Whether the exercises still in the session were reordered or relinked.
// Removing one for today is not a rearrangement.
export function layoutRearranged(baseline, current) {
  if (!baseline || !current) return false
  const expected = baselineWithout(baseline, new Set(current.map(slotId)))
  return expected.length !== current.length || expected.some((slot, i) =>
    slotId(slot) !== slotId(current[i]) || slot.supersetWithNext !== current[i].supersetWithNext)
}

// The layout to save: the session's own, with exercises removed for today put
// back where they belong. The server takes a template's every slot or none.
export function layoutToSave(baseline, current) {
  const merged = current.map((slot) => ({ ...slot }))
  const indexOf = (slot) => (slot ? merged.findIndex((m) => slotId(m) === slotId(slot)) : -1)
  baseline.forEach((slot, i) => {
    if (indexOf(slot) !== -1) return
    const before = indexOf(baseline[i - 1])
    const after = slot.supersetWithNext ? indexOf(baseline[i + 1]) : -1
    if (before !== -1 && baseline[i - 1].supersetWithNext) {
      merged.splice(before + 1, 0, { ...slot, supersetWithNext: merged[before].supersetWithNext })
      merged[before].supersetWithNext = true
    } else if (after !== -1) {
      merged.splice(after, 0, { ...slot, supersetWithNext: true })
    } else {
      // After the whole group its predecessor is in now, so no link is split.
      let at = before
      while (at !== -1 && merged[at].supersetWithNext && at < merged.length - 1) at += 1
      merged.splice(at + 1, 0, { ...slot, supersetWithNext: false })
    }
  })
  return numbered(merged)
}
