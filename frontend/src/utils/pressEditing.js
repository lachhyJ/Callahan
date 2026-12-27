// Hand corrections to a game's lap presses, for the press editor. Pure.
//
// Edits are two lists of seconds from the activity's start: presses to add,
// and recorded presses to drop. They mirror what the server stores, and the
// server applies them the same way (GameplayPoints.ApplyEdits), so the laps
// drawn here match the ones it will send back.

// A press this close to another one is the same press (the server's rule).
export const SAME_PRESS_SEC = 2
// No point is this short; a lap under it is a press made to get back in step.
export const MIN_POINT_SEC = 20

const sorted = (list) => [...list].sort((a, b) => a - b)

// The presses once the edits are on them.
export function currentPresses(recorded, { add, remove }) {
  const kept = recorded.filter((p) => !remove.includes(p))
  return sorted([...new Set([...kept, ...add])])
}

// Laps between presses: rest, point, rest, point. A half-time press makes a
// lap that is neither, and a rest follows it. Same rule as the server's.
export function lapsFor(presses, blockEnd, halfTimeStarts = []) {
  const inside = presses.filter((p) => p < blockEnd)
  let restNext = true
  return inside.map((start, i) => {
    const end = i + 1 < inside.length ? inside[i + 1] : blockEnd
    const half = halfTimeStarts.some((h) => Math.abs(h - start) <= SAME_PRESS_SEC)
    const kind = half ? 'half' : restNext ? 'rest' : end - start < MIN_POINT_SEC ? 'short' : 'point'
    restNext = half || !restNext
    return { start, end, kind }
  })
}

export const pointCount = (laps) => laps.filter((l) => l.kind === 'point').length

// Add a press at sec. Putting one back where a recorded press was dropped
// restores that press instead of adding a second.
export function withAdded(edits, recorded, sec) {
  const dropped = edits.remove.find((r) => Math.abs(r - sec) <= SAME_PRESS_SEC)
  if (dropped != null) return { ...edits, remove: edits.remove.filter((r) => r !== dropped) }
  const exists = currentPresses(recorded, edits).some((p) => Math.abs(p - sec) <= SAME_PRESS_SEC)
  if (exists) return edits
  return { ...edits, add: sorted([...edits.add, sec]) }
}

// The press nearest sec within `reach` seconds, or null: what a drag in
// remove mode is aiming at.
export function nearestPress(edits, recorded, sec, reach = 12) {
  const live = currentPresses(recorded, edits)
  return live.filter((p) => Math.abs(p - sec) <= reach).sort((a, b) => Math.abs(a - sec) - Math.abs(b - sec))[0] ?? null
}

// Remove the press nearest sec (within `reach` seconds): an added one is
// taken back, a recorded one is dropped. Null when there is nothing near.
export function withRemoved(edits, recorded, sec, reach = 12) {
  const near = nearestPress(edits, recorded, sec, reach)
  if (near == null) return null
  if (edits.add.includes(near)) return { ...edits, add: edits.add.filter((a) => a !== near) }
  return { ...edits, remove: sorted([...edits.remove, near]) }
}

// One row per edit, in time order, for the "Your edits" list.
export function editRows(edits) {
  return sorted([...edits.add, ...edits.remove]).map((sec) => ({
    sec,
    type: edits.add.includes(sec) ? 'add' : 'remove',
  }))
}

// Undo one edit by name.
export function withoutEdit(edits, row) {
  return row.type === 'add'
    ? { ...edits, add: edits.add.filter((a) => a !== row.sec) }
    : { ...edits, remove: edits.remove.filter((r) => r !== row.sec) }
}

// The verdicts once an edit row is undone: an accepted suggestion that made the
// row goes with it, or its label outlives the edit it describes. A move makes
// two rows, and undoing either means the move as suggested no longer stands.
// Suggestions are applied at their own exact seconds, so the second and the
// kind of edit are enough to match on. Returns the same list when nothing
// matches, so the caller can tell there is nothing to save.
export function verdictsWithoutEdit(verdicts, row) {
  const added = (v) => (v.type === 'drop' ? null : v.sec)
  const dropped = (v) => (v.type === 'drop' ? v.sec : v.from)
  const madeRow = (v) => v.verdict === 'accepted' && (row.type === 'add' ? added(v) : dropped(v)) === row.sec
  return verdicts.some(madeRow) ? verdicts.filter((v) => !madeRow(v)) : verdicts
}

export const isEmpty = (edits) => edits.add.length === 0 && edits.remove.length === 0

// Highest speed in each `bin`-second step from start to end, for drawing.
// t and spd are the stream's; trackOffset is how far the track's clock runs
// behind the activity's.
export function speedBins(t, spd, start, end, trackOffset = 0, bin = 2) {
  const out = new Array(Math.max(0, Math.ceil((end - start) / bin))).fill(0)
  for (let i = 0; i < t.length; i++) {
    const sec = t[i] - trackOffset
    if (sec < start || sec >= end) continue
    const k = Math.floor((sec - start) / bin)
    if ((spd[i] ?? 0) > out[k]) out[k] = spd[i]
  }
  return out
}
