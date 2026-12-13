const sum = (items, pick) => items.reduce((total, item) => total + pick(item), 0)

const median = (values) => {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

export const metresPerMin = (item) =>
  item.durationSec > 0 ? Math.round((item.distanceM / item.durationSec) * 60) : 0

// The rest before each half's first point is the wait at the line-up, not a
// rest between points, so it is left out of the typical rest and comparison.
const betweenPoints = (points) =>
  points.filter((p, i) => i > 0 && Boolean(p.secondHalf) === Boolean(points[i - 1].secondHalf))

export function summary(points) {
  const liveSec = sum(points, (p) => p.durationSec)
  const distanceM = sum(points, (p) => p.distanceM)
  const withHr = points.filter((p) => p.avgHr != null)
  const hrSec = sum(withHr, (p) => p.durationSec)
  return {
    count: points.length,
    liveSec,
    distanceM,
    metresPerMin: liveSec > 0 ? Math.round((distanceM / liveSec) * 60) : 0,
    highSpeedM: Math.round(sum(points, (p) => p.highSpeedM)),
    // Weighted by how long each point lasted; null when no point has a reading.
    avgHr: hrSec > 0 ? Math.round(sum(withHr, (p) => p.avgHr * p.durationSec) / hrSec) : null,
    typicalRestSec: median(betweenPoints(points).map((p) => p.restSec)),
  }
}

// Indexes of the longest point and the one with the most fast running.
export function standouts(points) {
  if (points.length === 0) return null
  const best = (pick) => points.reduce((at, p, i) => (pick(p) > pick(points[at]) ? i : at), 0)
  return { longest: best((p) => p.durationSec), hardest: best((p) => p.highSpeedM) }
}
