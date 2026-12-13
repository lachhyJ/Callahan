import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { formatElapsed } from '../utils/sessionHeartRate'

const ZOOMS = [1, 2, 4, 8]
const KIND_NAMES = { point: 'Point', rest: 'Rest', short: 'Short press', half: 'Half time' }
// Seconds shown either side of the first and last press.
const PAD_SEC = 120

// Wide enough apart that the labels don't run into each other at each zoom.
const tickStep = (zoom) => (zoom >= 8 ? 120 : zoom >= 4 ? 180 : zoom >= 2 ? 300 : 600)

// The player's lap presses on one row and what the GPS thinks was on-field
// time on another, on one clock. Where they disagree is where a press was
// probably missed or doubled. Zoomable, because a point is a few pixels wide
// on a phone at full length; tapping anywhere says what each row says there.
//
// laps are the analysis laps (seconds from the activity's start). offset is
// how many seconds later the GPS track's clock starts; segments, when given,
// are on the track's clock. checks with a moment get a marker. `focus` is
// { sec, n }: a new n zooms in and scrolls to sec.
export default function PressesVsGps({ laps, segments = null, offset = 0, totalSeconds = null, checks = [], focus = null, when }) {
  const [zoom, setZoom] = useState(1)
  const [picked, setPicked] = useState(null)
  const [target, setTarget] = useState(null)
  const scrollRef = useRef(null)

  const abs = laps.map((l) => ({ ...l, s: l.startSec + offset, e: l.startSec + l.durationSec + offset }))
  const t0 = abs.length ? Math.max(0, abs[0].s - PAD_SEC) : 0
  const t1 = abs.length ? Math.min(totalSeconds ?? Infinity, abs[abs.length - 1].e + PAD_SEC) : 0
  const span = Math.max(1, t1 - t0)
  const frac = (sec) => (sec - t0) / span
  const pct = (sec) => `${frac(sec) * 100}%`

  useEffect(() => {
    if (!focus) return
    setZoom((z) => Math.max(z, 4))
    setPicked(focus.sec + offset)
    setTarget({ f: frac(focus.sec + offset) })
    // frac and offset follow from the props; a new focus.n is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.n])

  // After the width has changed, put the wanted moment in the middle.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!target || !el) return
    el.scrollLeft = target.f * el.scrollWidth - el.clientWidth / 2
    setTarget(null)
  }, [target, zoom])

  if (abs.length === 0) return null

  function changeZoom(dir) {
    const next = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom) + dir))]
    if (next === zoom) return
    const el = scrollRef.current
    // Keep whatever is in the middle of the view in the middle.
    const mid = el ? (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth : 0.5
    setZoom(next)
    setTarget({ f: mid })
  }

  function pick(e) {
    const r = e.currentTarget.getBoundingClientRect()
    const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
    setPicked(Math.round(t0 + f * span))
  }

  const step = tickStep(zoom)
  const ticks = []
  for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) ticks.push(t)

  const lap = picked == null ? null : abs.find((l) => picked >= l.s && picked < l.e)
  const seg = picked == null || !segments ? null : segments.find((s) => picked >= s.startSec && picked < s.endSec)
  const visibleSegments = segments?.filter((s) => s.endSec > t0 && s.startSec < t1) ?? []

  return (
    <div className="pvg">
      <div className="pvg-controls">
        <h2 className="trend-chart-title">{segments ? 'Presses against GPS' : 'Presses'}</h2>
        <div className="pvg-zoom" role="group" aria-label="Zoom">
          <button type="button" aria-label="Zoom out" disabled={zoom === ZOOMS[0]} onClick={() => changeZoom(-1)}>−</button>
          <span aria-live="polite">{zoom}×</span>
          <button type="button" aria-label="Zoom in" disabled={zoom === ZOOMS[ZOOMS.length - 1]} onClick={() => changeZoom(1)}>+</button>
        </div>
      </div>
      <div className="pvg-frame">
        <div className="pvg-gutter" aria-hidden="true">
          <span>Presses</span>
          {segments && <span>GPS</span>}
        </div>
        <div className="pvg-scroll" ref={scrollRef}>
          <div className="pvg-inner" style={{ width: `${zoom * 100}%` }} onClick={pick}>
            <div className="pvg-row">
              {abs.map((l) => (
                <div
                  key={l.startSec}
                  className={`pvg-lap pvg-lap-${l.kind}${lap === l ? ' pvg-lap-picked' : ''}`}
                  style={{ left: pct(l.s), width: `${(Math.min(l.e, t1) - Math.max(l.s, t0)) / span * 100}%` }}
                />
              ))}
            </div>
            {segments && (
              <div className="pvg-row">
                {visibleSegments.map((s, i) => (
                  <div
                    key={i}
                    className={`pvg-gps ${s.onField ? 'pvg-gps-on' : 'pvg-gps-off'}`}
                    style={{ left: pct(Math.max(s.startSec, t0)), width: `${(Math.min(s.endSec, t1) - Math.max(s.startSec, t0)) / span * 100}%` }}
                  />
                ))}
              </div>
            )}
            {checks.filter((c) => c.atSec != null).map((c) => (
              <div key={c.key} className="pvg-flag" style={{ left: pct(c.atSec + offset) }} />
            ))}
            {picked != null && <div className="pvg-cursor" style={{ left: pct(picked) }} />}
            <div className="pvg-ticks">
              {ticks.map((t) => (
                <span
                  key={t}
                  className="pvg-tick"
                  // The end labels hang inward so the scroll box doesn't clip them.
                  style={{ left: pct(t), transform: frac(t) < 0.04 ? 'none' : frac(t) > 0.96 ? 'translateX(-100%)' : undefined }}
                >
                  {when(t - offset)}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
      <p className="pvg-detail" aria-live="polite">
        {picked == null ? 'Tap the timeline for details.' : (
          <>
            <strong>{when(picked - offset)}</strong>
            {lap ? ` · Press: ${KIND_NAMES[lap.kind] ?? lap.kind}, ${formatElapsed(lap.durationSec)}` : ' · Press: before or after the block'}
            {segments && <><br />{`GPS: ${seg ? (seg.onField ? 'on field' : 'off field') : 'no reading'}`}</>}
          </>
        )}
      </p>
      <div className="pvg-legend">
        <span><i className="pvg-swatch pvg-lap-point" /> Point</span>
        <span><i className="pvg-swatch pvg-lap-half" /> Half time</span>
        {segments && <span><i className="pvg-swatch pvg-gps-on" /> On field (GPS)</span>}
        {checks.some((c) => c.atSec != null) && <span><i className="pvg-swatch pvg-swatch-flag" /> To check</span>}
      </div>
    </div>
  )
}
