import { formatElapsed } from './sessionHeartRate'

// Things on a gameplay block worth a second look, for the Detail tab. Each has
// a key that stays the same for the same moment, so "checked" survives a reload.
// Pure: describeCheck turns one into words.

// A point this many times the median length, and at least this long, may be
// two points with a press missed between them.
const LONG_FACTOR = 2
const LONG_MIN_SEC = 150
// Counts this far apart say the press count or the GPS count is wrong.
const COUNT_GAP = 2

const medianOf = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

// analysis: the block's { points, laps, flags }. gpsPoints and scoreTotal are
// null when unknown. Returns checks in time order, those with no moment last.
export function findChecks({ analysis, gpsPoints = null, scoreTotal = null }) {
  const { points, laps, flags } = analysis
  const checks = []
  const nextPoint = (sec) => points.findIndex((p) => p.startSec > sec) + 1 || null

  for (const f of flags) {
    checks.push({ key: `rest:${f.atSec}`, kind: 'rest', atSec: f.atSec, mps: f.mps, point: nextPoint(f.atSec) })
  }

  if (points.length >= 4) {
    const usual = medianOf(points.map((p) => p.durationSec))
    points.forEach((p, i) => {
      if (p.durationSec >= LONG_MIN_SEC && p.durationSec > usual * LONG_FACTOR) {
        checks.push({ key: `long:${p.startSec}`, kind: 'long', atSec: p.startSec, point: i + 1, durationSec: p.durationSec, usualSec: Math.round(usual) })
      }
    })
  }

  for (const l of laps) {
    if (l.kind === 'short') checks.push({ key: `short:${l.startSec}`, kind: 'short', atSec: l.startSec, durationSec: l.durationSec })
  }

  checks.sort((a, b) => a.atSec - b.atSec)

  if (gpsPoints != null && Math.abs(gpsPoints - points.length) >= COUNT_GAP) {
    checks.push({ key: 'count', kind: 'count', atSec: null, gpsPoints, pressPoints: points.length })
  }
  if (scoreTotal != null && points.length > scoreTotal) {
    checks.push({ key: 'over', kind: 'over', atSec: null, scoreTotal, pressPoints: points.length })
  }
  return checks
}

// { title, detail } for one check. when(sec) formats a moment in the game.
export function describeCheck(check, when) {
  switch (check.kind) {
    case 'rest':
      return {
        title: check.point ? `Hard running in the rest before point ${check.point}` : 'Hard running in a rest',
        detail: `At ${when(check.atSec)}, up to ${check.mps.toFixed(1)} m/s. A press may be late or missing.`,
      }
    case 'long':
      return {
        title: `Point ${check.point} is ${formatElapsed(check.durationSec)}`,
        detail: `Your usual is ${formatElapsed(check.usualSec)}. Two points may have run together with a press missed.`,
      }
    case 'short':
      return {
        title: `${Math.round(check.durationSec)} s press at ${when(check.atSec)} ignored`,
        detail: 'Under 20 s, so it is not counted as a point.',
      }
    case 'count':
      return {
        title: `Presses count ${check.pressPoints} points, GPS ${check.gpsPoints}`,
        detail: 'Look for a missed or doubled press where the two rows below disagree.',
      }
    case 'over':
      return {
        title: `${check.pressPoints} points, but the game only had ${check.scoreTotal}`,
        detail: 'A press was probably doubled, or the final score is wrong.',
      }
    default:
      return { title: check.key, detail: '' }
  }
}
