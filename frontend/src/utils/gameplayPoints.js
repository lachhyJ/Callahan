const sum = (items, pick) => items.reduce((total, item) => total + pick(item), 0)

const median = (values) => {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

export const metresPerMin = (item) =>
  item.durationSec > 0 ? Math.round((item.distanceM / item.durationSec) * 60) : 0

const figures = (group) => {
  const sec = sum(group, (p) => p.durationSec)
  return {
    metresPerMin: sec > 0 ? Math.round((sum(group, (p) => p.distanceM) / sec) * 60) : 0,
    fastPerPoint: Math.round(sum(group, (p) => p.highSpeedM) / group.length),
  }
}

// The rest before each half's first point is the wait at the line-up, not a
// rest between points, so it is left out of the typical rest and comparison.
const betweenPoints = (points) =>
  points.filter((p, i) => i > 0 && Boolean(p.secondHalf) === Boolean(points[i - 1].secondHalf))

export function summary(points) {
  const liveSec = sum(points, (p) => p.durationSec)
  const distanceM = sum(points, (p) => p.distanceM)
  return {
    count: points.length,
    liveSec,
    distanceM,
    metresPerMin: liveSec > 0 ? Math.round((distanceM / liveSec) * 60) : 0,
    typicalRestSec: median(betweenPoints(points).map((p) => p.restSec)),
  }
}

// A smaller change than this in m per min between halves reads as held.
const HELD_WITHIN = 0.05

// First half against second half, for "did I fade": either side of half time
// if it was marked, else the points split down the middle (an odd one left out
// of both). Null under four points, or under two on a side of half time.
export function halves(points) {
  if (points.length < 4) return null
  const marked = points.some((p) => p.secondHalf)
  const n = Math.floor(points.length / 2)
  const before = marked ? points.filter((p) => !p.secondHalf) : points.slice(0, n)
  const after = marked ? points.filter((p) => p.secondHalf) : points.slice(-n)
  if (before.length < 2 || after.length < 2) return null
  const first = figures(before)
  const second = figures(after)
  const change = second.metresPerMin - first.metresPerMin
  const held = Math.abs(change) <= first.metresPerMin * HELD_WITHIN
  const verdict = held ? 'held' : change < 0 ? 'faded' : 'picked up'
  return { first, second, verdict, marked }
}

// Indexes of the longest point and the one with the most fast running.
export function standouts(points) {
  if (points.length === 0) return null
  const best = (pick) => points.reduce((at, p, i) => (pick(p) > pick(points[at]) ? i : at), 0)
  return { longest: best((p) => p.durationSec), hardest: best((p) => p.highSpeedM) }
}

// Points after the longer half of rests against points after the shorter half.
// Null under four rests; an odd middle one is left out of both.
export function restComparison(points) {
  const rested = betweenPoints(points).sort((a, b) => a.restSec - b.restSec)
  if (rested.length < 4) return null
  const n = Math.floor(rested.length / 2)
  const group = (g) => ({ ...figures(g), restSec: median(g.map((p) => p.restSec)), count: g.length })
  return { shorter: group(rested.slice(0, n)), longer: group(rested.slice(-n)) }
}

// Puts each warning between the rows where it happened: ahead of the first row
// that starts after it, or at the end.
export function withWarnings(rows, flags) {
  const pending = [...flags].sort((a, b) => a.atSec - b.atSec)
  const out = []
  for (const row of rows) {
    while (pending.length > 0 && pending[0].atSec < row.startSec) out.push({ warning: pending.shift() })
    out.push({ row })
  }
  return out.concat(pending.map((warning) => ({ warning })))
}
