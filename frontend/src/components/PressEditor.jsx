import { useMemo, useRef, useState } from 'react'
import { setGameplayEdits } from '../api/client'
import { formatElapsed } from '../utils/sessionHeartRate'
import {
  currentPresses, editRows, isEmpty, lapsFor, nearestPress, pointCount, speedBins, withAdded, withoutEdit, withRemoved,
} from '../utils/pressEditing'

// Seconds on each row, and the width of one speed bar.
const STRIP_SEC = 300
const BIN_SEC = 2
// The usual high-speed-running line (ClubSessionMetrics.HighSpeedMps).
const HIGH_SPEED_MPS = 5.5
const SPEED_TOP_MPS = 8
const BAND_PCT = 18
// A finger is about this wide, so a drag aims at a press within this many
// pixels, whatever the screen width.
const REACH_PX = 28
const MIN_REACH_SEC = 12
// Presses closer than this on one row would print their times over each other,
// so each takes the next line down from the one before it.
const LABEL_CLASH_SEC = 40

// Whole minutes since the game started that fall in [a, b), for the axis.
function minuteMarks(a, b, origin) {
  const marks = []
  for (let t = origin + Math.ceil((a - origin) / 60) * 60; t < b; t += 60) marks.push(t)
  return marks
}

function labelRow(all, i) {
  let row = 0
  for (let k = 1; k <= i && all[i - k + 1] - all[i - k] < LABEL_CLASH_SEC; k++) row = (row + 1) % 3
  return row
}

const MODES = [
  { key: 'look', label: 'Read' },
  { key: 'add', label: 'Add press' },
  { key: 'remove', label: 'Remove press' },
]
const HINTS = {
  look: 'Touch the chart and slide to read the time and speed.',
  add: 'Touch where a press was missed, slide to line it up, lift to place it.',
  remove: 'Touch near a press, slide until it is the one lit, lift to drop it.',
}

// Speed against time in 5 minute rows, with the laps as bands behind it, so
// you can see when you were moving and when you weren't and put presses where
// they belong. Edits save as you go and the laps and counts redraw at once;
// Undo takes back the last one, and each edit in the list can be undone alone.
//
// analysis: the block's GameplayAnalysisDto. track: { t, spd } from the stream.
// trackOffset: seconds the track's clock runs behind the activity's.
// onSaved(): the host reloads the analysis after a save.
export default function PressEditor({ analysis, track, trackOffset = 0, activityId, blockStart, when, onSaved }) {
  const recorded = analysis.recordedPresses
  const blockEnd = analysis.blockEndSec
  const half = analysis.halfTimeStarts
  // Time since the game started (the block's first press) leads; the time of
  // day goes beside it wherever there is room for both.
  const game = (sec) => formatElapsed(Math.max(0, sec - blockStart))
  const stamp = (sec) => `${game(sec)} in · ${when(sec)}`
  const [edits, setEdits] = useState({ add: analysis.addedPresses ?? [], remove: analysis.removedPresses ?? [] })
  const [past, setPast] = useState([])
  const [mode, setMode] = useState('look')
  const [readout, setReadout] = useState(null)
  const [drag, setDrag] = useState(null)
  const [err, setErr] = useState(null)
  const chain = useRef(Promise.resolve())

  const start = recorded.length ? Math.max(0, Math.min(recorded[0], ...edits.add) - 10) : 0
  const bins = useMemo(
    () => speedBins(track.t, track.spd, start, blockEnd, trackOffset, BIN_SEC),
    [track, start, blockEnd, trackOffset],
  )
  const baseLaps = useMemo(() => lapsFor(currentPresses(recorded, { add: [], remove: [] }), blockEnd, half), [recorded, blockEnd, half])
  const presses = currentPresses(recorded, edits)
  const laps = lapsFor(presses, blockEnd, half)
  const rows = editRows(edits)

  // Saves go one after another, each carrying the latest edits.
  function save(next) {
    setErr(null)
    chain.current = chain.current
      .then(() => setGameplayEdits(activityId, blockStart, next.add, next.remove))
      .then(() => onSaved?.())
      .catch((e) => setErr(e.message))
  }

  function change(next, said) {
    if (!next || next === edits) return
    setPast((p) => [...p, edits])
    setEdits(next)
    setReadout(said)
    save(next)
  }

  function undo() {
    const prev = past[past.length - 1]
    if (!prev) return
    setPast(past.slice(0, -1))
    setEdits(prev)
    setReadout('Undid the last edit')
    save(prev)
  }

  // What a touch at sec would do, for the live readout and on lifting.
  function aim(sec, reach) {
    const at = Math.round(sec)
    if (mode === 'look') {
      const v = bins[Math.floor((at - start) / BIN_SEC)] ?? 0
      return { at, text: `${stamp(at)} · ${v.toFixed(1)} m/s` }
    }
    if (mode === 'add') {
      const clash = withAdded(edits, recorded, at) === edits
      return { at, text: clash ? `A press is already at ${stamp(at)}` : `Add a press at ${stamp(at)}` }
    }
    const target = nearestPress(edits, recorded, at, reach)
    return { at, target, text: target == null ? 'No press near your finger, slide closer' : `Drop the press at ${stamp(target)}` }
  }

  function commit(d) {
    const { at, target } = aim(d.sec, d.reach)
    if (mode === 'add') change(withAdded(edits, recorded, at), `Added a press at ${stamp(at)}`)
    else if (mode === 'remove' && target != null) change(withRemoved(edits, recorded, target, 0), `Dropped the press at ${stamp(target)}`)
    else if (mode === 'look') setReadout(aim(d.sec, d.reach).text)
  }

  // Touch down, slide, lift: the readout up top follows the finger, so a
  // first touch that lands a little off can be slid onto the right moment
  // before anything is changed. A vertical swipe still scrolls the page and
  // is cancelled by the browser, so it changes nothing.
  const secAt = (e, a, b) => {
    const r = e.currentTarget.getBoundingClientRect()
    const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
    return { sec: a + f * (b - a), reach: Math.max(MIN_REACH_SEC, (REACH_PX / r.width) * (b - a)) }
  }
  const down = (e, a, b) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    setDrag({ a, ...secAt(e, a, b) })
  }
  const move = (e, a, b) => { if (drag) setDrag({ a, ...secAt(e, a, b) }) }
  const up = (e, a, b) => {
    if (!drag) return
    commit({ a, ...secAt(e, a, b) })
    setDrag(null)
  }

  const strips = []
  for (let a = start; a < blockEnd; a += STRIP_SEC) strips.push(a)
  const pointsNow = pointCount(laps)
  const pointsThen = pointCount(baseLaps)
  const aimed = drag ? aim(drag.sec, drag.reach) : null

  return (
    <section className="pe">
      <h2 className="trend-chart-title">Fix presses</h2>
      <div className="pe-sticky">
      <div className="pe-bar">
        <div>
          <strong>{pointsNow} {pointsNow === 1 ? 'point' : 'points'}</strong>
          <span className="pe-sub"> {isEmpty(edits) ? 'as recorded' : `recorded: ${pointsThen} · ${rows.length} ${rows.length === 1 ? 'edit' : 'edits'}`}</span>
        </div>
        <div className="pe-actions">
          <button type="button" className="game-text-btn" disabled={past.length === 0} onClick={undo}>Undo</button>
          <button type="button" className="game-text-btn" disabled={isEmpty(edits)} onClick={() => change({ add: [], remove: [] }, 'Back to the laps as recorded')}>Reset</button>
        </div>
      </div>
      <div className="pe-modes" role="group" aria-label="Tap to">
        {MODES.map((m) => (
          <button key={m.key} type="button" aria-pressed={mode === m.key} className={mode === m.key ? 'pe-on' : undefined} onClick={() => { setMode(m.key); setReadout(null) }}>
            {m.label}
          </button>
        ))}
      </div>
      <p className="pe-read" aria-live="polite">{aimed?.text ?? readout ?? HINTS[mode]}</p>
      </div>
      {err && <p className="error">{err}</p>}

      <div className="pe-legend">
        <span><i className="pe-sw pe-k-point" />point</span>
        <span><i className="pe-sw pe-k-half" />half time</span>
        <span><i className="pe-sw pe-k-short" />short press</span>
        <span><i className="pe-sw pe-fast" />over {HIGH_SPEED_MPS} m/s</span>
      </div>

      {strips.map((a) => {
        const b = Math.min(blockEnd, a + STRIP_SEC)
        const x = (sec) => ((sec - a) / (b - a)) * 100
        const inStrip = laps.filter((l) => l.end > a && l.start < b)
        const shown = [...new Set([...recorded, ...edits.add])].filter((p) => p >= a && p < b)
        return (
          <div key={a} className="pe-strip">
            <div
              className="pe-plot"
              onPointerDown={(e) => down(e, a, b)}
              onPointerMove={(e) => move(e, a, b)}
              onPointerUp={(e) => up(e, a, b)}
              onPointerCancel={() => setDrag(null)}
            >
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                {inStrip.map((l) => (
                  <rect key={`band${l.start}`} className={`pe-k-${l.kind}`} x={x(Math.max(l.start, a))} y="0" width={x(Math.min(l.end, b)) - x(Math.max(l.start, a))} height={BAND_PCT} />
                ))}
                {bins.map((v, i) => {
                  const sec = start + i * BIN_SEC
                  if (sec < a || sec >= b || v <= 0.2) return null
                  const h = Math.min(v / SPEED_TOP_MPS, 1) * (100 - BAND_PCT - 6)
                  return <rect key={`bar${i}`} className={v >= HIGH_SPEED_MPS ? 'pe-fast' : 'pe-bar-slow'} x={x(sec)} y={100 - h} width={(BIN_SEC / (b - a)) * 100 + 0.15} height={h} />
                })}
                <line className="pe-guide" x1="0" x2="100" y1={100 - (HIGH_SPEED_MPS / SPEED_TOP_MPS) * (100 - BAND_PCT - 6)} y2={100 - (HIGH_SPEED_MPS / SPEED_TOP_MPS) * (100 - BAND_PCT - 6)} />
                {shown.map((p) => {
                  const added = edits.add.includes(p)
                  const dropped = edits.remove.includes(p)
                  const aimedAt = aimed?.target === p
                  return <line key={`line${p}`} className={`${added ? 'pe-press pe-press-add' : dropped ? 'pe-press pe-press-drop' : 'pe-press'}${aimedAt ? ' pe-press-aim' : ''}`} x1={x(p)} x2={x(p)} y1="0" y2="100" />
                })}
              </svg>
              {inStrip.filter((l) => l.kind === 'point' && l.end - l.start >= 40 && l.end <= b + 1 && l.start >= a - 1).map((l) => (
                <span key={`lap${l.start}`} className="pe-lap-label" style={{ left: `${x(l.start)}%` }}>{formatElapsed(l.end - l.start)}</span>
              ))}
              {shown.sort((a1, b1) => a1 - b1).map((p, i, all) => (
                <span key={`press${p}`} className={`pe-press-label${edits.add.includes(p) ? ' pe-label-add' : edits.remove.includes(p) ? ' pe-label-drop' : ''}`} style={{ left: `${x(p)}%`, top: 22 + 11 * labelRow(all, i) }}>
                  {edits.add.includes(p) ? '+' : edits.remove.includes(p) ? '−' : ''}{game(p)}
                </span>
              ))}
              {drag?.a === a && <span className="pe-cursor" style={{ left: `${x(drag.sec)}%` }} />}
            </div>
            <div className="pe-axis" aria-hidden="true">
              {minuteMarks(a, b, blockStart).map((t) => <span key={t} style={{ left: `${x(t)}%` }}>{game(t)}</span>)}
            </div>
          </div>
        )
      })}

      <h3 className="pe-h3">Your edits</h3>
      {rows.length === 0 ? (
        <p className="game-method-note">None. The laps are as the watch recorded them.</p>
      ) : (
        <ul className="pe-edits">
          {rows.map((r) => (
            <li key={`${r.type}${r.sec}`}>
              <span className={r.type === 'add' ? 'pe-label-add' : 'pe-label-drop'}>
                {r.type === 'add' ? '+ Added a press at' : '− Dropped the press at'} {game(r.sec)} <span className="pe-sub">in · {when(r.sec)}</span>
              </span>
              <button type="button" className="game-text-btn" onClick={() => change(withoutEdit(edits, r), 'Undid that edit')}>Undo</button>
            </li>
          ))}
        </ul>
      )}
      <p className="game-method-note">Changing a press is a drop then an add. The first lap is the line-up.</p>
    </section>
  )
}
