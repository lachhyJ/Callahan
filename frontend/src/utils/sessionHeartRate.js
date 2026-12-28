import { formatClock } from './format'

// Pure helpers behind the gym session's heart-rate chart: turn the stored
// stream into drawable line segments, and the logged sets into exercise blocks
// to shade behind it.

// Garmin's strength stream is irregular: one sample every ~2 s, up to 17 s
// apart in the sessions checked 2026-12-01. 20 s means the pen only lifts for a
// genuine dropout, never for the normal uneven spacing.
const GAP_SECONDS = 20

// Splits the stream into runs with no gap longer than gapSeconds, so a line can
// lift the pen across a dropout instead of drawing a straight line over it.
export function hrSegments(stream, gapSeconds = GAP_SECONDS) {
  const segments = []
  let cur = []
  for (let i = 0; i < stream.t.length; i += 1) {
    if (cur.length > 0 && stream.t[i] - cur[cur.length - 1].t > gapSeconds) {
      segments.push(cur)
      cur = []
    }
    cur.push({ t: stream.t[i], bpm: stream.hr[i] })
  }
  if (cur.length > 0) segments.push(cur)
  return segments
}

// The y-axis range as [lo, hi] in whole tens. Trimmed to the 1st-99th
// percentile, because a wrist sensor throws the odd implausible reading (28 bpm
// mid-squat) and letting one of them set the axis flattens the real session.
// Readings outside the range are clamped by the caller, not dropped.
export function hrDomain(hr) {
  const sorted = [...hr].sort((a, b) => a - b)
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]
  const lo = Math.floor(at(0.01) / 10) * 10
  const hi = Math.ceil(at(0.99) / 10) * 10
  return [lo, Math.max(hi, lo + 20)]
}

// Groups the session's ticked sets into exercise blocks, in time order. Each
// block is the stretch of the session spent on one exercise - or on a
// superset, which comes out as one block because its members' tick spans
// interleave (A1 B1 A2 B2): two exercises merge when one's first tick falls
// before the other's last. Nothing here knows about templates, so a superset
// is recognised from what was actually done, not what was planned.
//
// A block runs from the previous block's final tick to its own final tick, so
// the rest after an exercise's last set belongs to that exercise and the move
// to the next one is the boundary. The first block starts at the session start
// (startMs = null; the caller substitutes the chart's left edge).
//
// Sets without a completedAt (any session before 2026-11-06) are ignored, so
// such a session simply gets no blocks.
export function exerciseBlocks(sets) {
  const byExercise = new Map()
  for (const s of sets) {
    if (!s.completedAt) continue
    const ms = new Date(s.completedAt).getTime()
    const e = byExercise.get(s.exerciseId)
    if (e) {
      e.first = Math.min(e.first, ms)
      e.last = Math.max(e.last, ms)
    } else {
      byExercise.set(s.exerciseId, { name: s.exerciseName, first: ms, last: ms })
    }
  }

  const spans = [...byExercise.values()].sort((a, b) => a.first - b.first)
  const merged = []
  for (const span of spans) {
    const prev = merged[merged.length - 1]
    if (prev && span.first < prev.last) {
      prev.names.push(span.name)
      prev.last = Math.max(prev.last, span.last)
    } else {
      merged.push({ names: [span.name], last: span.last })
    }
  }

  return merged.map((b, i) => ({
    label: b.names.join(' + '),
    startMs: i === 0 ? null : merged[i - 1].last,
    endMs: b.last,
  }))
}

// "42:07" - formatClock for a measured time, which can be fractional or land just
// below zero.
export function formatElapsed(totalSeconds) {
  return formatClock(Math.max(0, Math.round(totalSeconds)))
}
