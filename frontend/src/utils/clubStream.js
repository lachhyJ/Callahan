// Pure helpers behind the club session's speed / heart-rate chart: reduce the
// per-sample stream (one reading every 1-2 s, ~4000 over a 2 h session) to one
// point per drawable column, and find which lap a moment falls in.

// Matches ClubSessionMetrics.HighSpeedMps: the line drawn on the speed panel is
// the same threshold the high-speed tiles count against.
export const HIGH_SPEED_MPS = 5.5

// A gap longer than this in the stream lifts the pen (watch paused, GPS lost).
export const GAP_SECONDS = 20

// GPS speed has single-reading spikes; averaging over a few seconds keeps a
// real 3-5 s burst while flattening a lone jump.
export const SMOOTH_SECONDS = 4

// Trailing-and-leading mean of speed over +/- halfWindow seconds. Two pointers,
// so it stays linear on a long session.
export function smoothSpeed(t, spd, halfWindow = SMOOTH_SECONDS / 2) {
  const out = new Array(spd.length)
  let lo = 0
  let hi = -1
  let sum = 0
  for (let i = 0; i < t.length; i += 1) {
    while (hi + 1 < t.length && t[hi + 1] <= t[i] + halfWindow) {
      hi += 1
      sum += spd[hi]
    }
    while (t[lo] < t[i] - halfWindow) {
      sum -= spd[lo]
      lo += 1
    }
    out[i] = sum / (hi - lo + 1)
  }
  return out
}

// One point per bucket of `bucketSec` seconds, as runs split at gaps so the
// line can lift across them. Speed keeps the bucket's peak (of the smoothed
// series), so a short sprint still shows at phone width where a bucket is
// ~30 s; heart rate keeps the mean of its readings, skipping nulls. A bucket
// with no HR reading leaves hr null on that point.
export function bucketStream(stream, bucketSec) {
  const { t, spd, hr } = stream
  const smooth = smoothSpeed(t, spd)
  const buckets = []
  let cur = null
  for (let i = 0; i < t.length; i += 1) {
    const b = Math.floor(t[i] / bucketSec)
    if (!cur || cur.b !== b) {
      cur = { b, tSum: 0, n: 0, spd: 0, hrSum: 0, hrN: 0, firstT: t[i], lastT: t[i] }
      buckets.push(cur)
    }
    cur.tSum += t[i]
    cur.n += 1
    cur.lastT = t[i]
    cur.spd = Math.max(cur.spd, smooth[i])
    if (hr && hr[i] != null) {
      cur.hrSum += hr[i]
      cur.hrN += 1
    }
  }

  const runs = []
  let run = []
  let prev = null
  for (const c of buckets) {
    if (prev && c.firstT - prev.lastT > GAP_SECONDS) {
      runs.push(run)
      run = []
    }
    run.push({ t: c.tSum / c.n, spd: c.spd, hr: c.hrN ? c.hrSum / c.hrN : null })
    prev = c
  }
  if (run.length) runs.push(run)
  return runs
}

// Splits a run into sub-runs wherever hr is null, for the HR line.
export function hrRuns(runs) {
  const out = []
  for (const run of runs) {
    let cur = []
    for (const p of run) {
      if (p.hr == null) {
        if (cur.length) out.push(cur)
        cur = []
      } else {
        cur.push(p)
      }
    }
    if (cur.length) out.push(cur)
  }
  return out
}

// The lap a moment falls in, or null. Laps are half-open [start, end) except
// the last, which includes its end so the final sample is still placed.
export function lapAt(laps, sec) {
  for (let i = 0; i < laps.length; i += 1) {
    const l = laps[i]
    if (sec >= l.startSec && (sec < l.endSec || (i === laps.length - 1 && sec === l.endSec))) return l
  }
  return null
}

// Nearest bucketed point to `sec` across all runs.
export function nearestPoint(runs, sec) {
  let best = null
  let bestD = Infinity
  for (const run of runs) {
    for (const p of run) {
      const d = Math.abs(p.t - sec)
      if (d < bestD) {
        bestD = d
        best = p
      }
    }
  }
  return best
}
