// Presses that are probably missing, doubled or late, worked out from the
// speed track and the laps. Pure: the editor shows each as a ghost marker to
// accept or dismiss, and nothing is saved until it is accepted.
//
// Three signals, applied in this order so each sees the laps the earlier ones
// would leave:
//   doubled  two presses a few seconds apart: the later one is dropped.
//   late     a burst of hard running that starts inside a rest and carries on
//            past the press that ends it: that press is moved earlier.
//   missing  a burst of hard running in the middle of a rest: a press is added
//            just before it, and one after it if the next press is far off.
// Tuned on two games corrected by hand (see pressSuggestions.test.js), then
// checked against five more (games 89-92 and 94) that were not used to fit it.
import { lapsFor, SAME_PRESS_SEC } from './pressEditing'

// Running faster than this counts as hard running (ClubSessionMetrics.HighSpeedMps).
export const HIGH_SPEED_MPS = 5.5
// Two presses closer than this are one press made twice.
export const DOUBLED_SEC = 20
// Running faster than this is running, not walking or jogging back.
const RUN_MPS = 3.5
// A stride or two slower than RUN_MPS does not end a run.
const RUN_GAP_SEC = 6
// Runs this close together are one burst. In the hand-corrected games the gaps
// between runs inside one point reached 74 s, and the gaps across a rest never
// fell under 76 s, so this sits just under that.
const BURST_GAP_SEC = 65
// A press that starts a point is made about this long before the first hard run.
const LEAD_SEC = 10
// A burst starting this close before the press that ends its rest, and still
// going after it, means that press was late, not that one is missing.
const LATE_SEC = 40
// A move smaller than this is not worth suggesting.
const MIN_MOVE_SEC = 8
// A burst this soon after a rest began is the start of a point whose press
// has the wrong kind, which is a different problem (the parity of the laps).
const MIN_INTO_REST_SEC = 20
// After a burst ends, the point is over once the next press is this far off.
const END_GAP_SEC = 240
const END_LAG_SEC = 4

// Bursts of hard running as { on, off } seconds, from bins of `binSec` seconds
// holding the highest speed in each, the first starting at `start`. A burst is
// a stretch of running (above RUN_MPS, gaps of a few seconds allowed) that
// has some hard running in it, and bursts close together are one.
export function bursts(bins, binSec, start, gap = BURST_GAP_SEC) {
  const runs = []
  bins.forEach((v, i) => {
    if (v < RUN_MPS) return
    const sec = start + i * binSec
    const last = runs[runs.length - 1]
    if (last && sec - last.off <= RUN_GAP_SEC) {
      last.off = sec + binSec
      last.hard ||= v >= HIGH_SPEED_MPS
    } else runs.push({ on: sec, off: sec + binSec, hard: v >= HIGH_SPEED_MPS })
  })
  const out = []
  for (const r of runs) {
    if (!r.hard) continue
    const last = out[out.length - 1]
    if (last && r.on - last.off <= gap) last.off = r.off
    else out.push({ on: r.on, off: r.off })
  }
  return out
}

const without = (list, sec) => list.filter((p) => p !== sec)
const sortedWith = (list, sec) => [...list, sec].sort((a, b) => a - b)

// The suggestions for a block, in time order. Each is
//   { key, type: 'add' | 'drop' | 'move', sec, from?, why }
// where a move drops `from` and adds `sec`.
// presses: the current presses. half: half-time press seconds.
export function suggestPresses({ presses, half = [], blockEnd, bins, binSec, start }) {
  let working = [...presses].sort((a, b) => a - b)
  const out = []
  const isHalf = (p) => half.some((h) => Math.abs(h - p) <= SAME_PRESS_SEC)

  // Doubled: keep the first, unless the second is the half-time press.
  for (let i = 0; i + 1 < working.length; i++) {
    const a = working[i]
    const b = working[i + 1]
    if (b - a >= DOUBLED_SEC) continue
    // The game's first press and the one that ends half time are each followed
    // by a second press a few seconds later that starts the first point.
    if (a === presses[0] || lapsFor(working, blockEnd, half).some((l) => l.kind === 'half' && l.end === a)) continue
    const drop = isHalf(b) ? a : b
    out.push({ key: `drop:${drop}`, type: 'drop', sec: drop, why: 'doubled' })
    working = without(working, drop)
    i--
  }

  // Running in a rest: late press, or a missing one.
  for (const burst of bursts(bins, binSec, start)) {
    const lap = lapsFor(working, blockEnd, half).find((l) => l.start <= burst.on && burst.on < l.end)
    if (!lap || lap.kind !== 'rest') continue
    const at = Math.round(burst.on - LEAD_SEC)
    const endsAtPress = lap.end < blockEnd
    if (endsAtPress && lap.end - burst.on <= LATE_SEC && burst.off > lap.end + SAME_PRESS_SEC) {
      if (lap.end - at < MIN_MOVE_SEC || at <= lap.start) continue
      out.push({ key: `move:${lap.end}`, type: 'move', sec: at, from: lap.end, why: 'late' })
      working = sortedWith(without(working, lap.end), at)
      continue
    }
    if (burst.on - lap.start < MIN_INTO_REST_SEC) continue
    out.push({ key: `add:${at}`, type: 'add', sec: at, why: 'missing' })
    working = sortedWith(working, at)
    const next = working.find((p) => p > at)
    if ((next ?? blockEnd) - burst.off > END_GAP_SEC) {
      const end = Math.round(burst.off + END_LAG_SEC)
      out.push({ key: `add:${end}`, type: 'add', sec: end, why: 'end' })
      working = sortedWith(working, end)
    }
  }

  return out.sort((a, b) => a.sec - b.sec)
}

// How the suggestions line up with a set of hand edits, for tuning: an edit is
// found when a suggestion of the same kind lands within `tol` seconds of it.
// A move counts for the press it drops and the press it adds.
export function scoreSuggestions(suggestions, edits, tol = 20) {
  const adds = suggestions.flatMap((s) => (s.type === 'add' || s.type === 'move' ? [s.sec] : []))
  const drops = suggestions.flatMap((s) => (s.type === 'drop' ? [s.sec] : s.type === 'move' ? [s.from] : []))
  const near = (list, sec) => list.some((x) => Math.abs(x - sec) <= tol)
  const foundAdd = edits.add.filter((a) => near(adds, a))
  const foundDrop = edits.remove.filter((r) => near(drops, r))
  const used = (s) => {
    const hits = (list, sec) => list.some((x) => Math.abs(x - sec) <= tol)
    if (s.type === 'add') return hits(edits.add, s.sec)
    if (s.type === 'drop') return hits(edits.remove, s.sec)
    return hits(edits.add, s.sec) || hits(edits.remove, s.from)
  }
  return {
    found: foundAdd.length + foundDrop.length,
    total: edits.add.length + edits.remove.length,
    missed: { add: edits.add.filter((a) => !foundAdd.includes(a)), remove: edits.remove.filter((r) => !foundDrop.includes(r)) },
    extra: suggestions.filter((s) => !used(s)),
  }
}
