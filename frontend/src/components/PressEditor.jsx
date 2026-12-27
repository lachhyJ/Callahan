import { useEffect, useMemo, useRef, useState } from 'react'
import { setGameplayEdits, setGameplaySuggestions } from '../api/client'
import { formatElapsed } from '../utils/sessionHeartRate'
import { describeCheck } from '../utils/gameplayChecks'
import { suggestPresses } from '../utils/pressSuggestions'
import {
  currentPresses, editRows, isEmpty, lapsFor, nearestPress, pointCount, speedBins, verdictsWithoutEdit, withAdded, withoutEdit, withRemoved,
} from '../utils/pressEditing'

// Seconds on each row, and the width of one speed bar.
const STRIP_SEC = 300
const BIN_SEC = 2
// The usual high-speed-running line (ClubSessionMetrics.HighSpeedMps).
const HIGH_SPEED_MPS = 5.5
const SPEED_TOP_MPS = 8
const BAND_PCT = 18
// The GPS on-field row sits just under the laps, and the speed bars under that.
const GPS_Y = BAND_PCT + 1.5
const GPS_H = 9
const BARS_H = 100 - GPS_Y - GPS_H - 6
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

// Apply one suggestion to the edits: a move is a drop and an add.
function applySuggestion(edits, recorded, s) {
  if (s.type === 'add') return withAdded(edits, recorded, s.sec)
  if (s.type === 'drop') return withRemoved(edits, recorded, s.sec, 0) ?? edits
  const dropped = withRemoved(edits, recorded, s.from, 0) ?? edits
  return withAdded(dropped, recorded, s.sec)
}

// A check this close to a suggestion is about the same press.
const CHECK_REACH_SEC = 30

const SUGGESTION_TEXT = {
  doubled: 'Two presses a few seconds apart, so one of them was probably made twice.',
  late: 'Hard running starts before this press, so it was probably made late.',
  missing: 'Hard running starts here, in the middle of a rest with no press near it.',
  end: 'The running stops here and the next press is a long way off.',
}
// A verdict keeps the suggestion's own fields, so it still reads on its own
// once the presses around it have been edited.
function verdictFor(g, verdict) {
  return { key: g.key, type: g.type, sec: g.sec, from: g.from ?? null, why: g.why, verdict, at: new Date().toISOString() }
}
const withVerdicts = (list, gs, verdict) => [...list.filter((v) => !gs.some((g) => g.key === v.key)), ...gs.map((g) => verdictFor(g, verdict))]

const SUGGESTION_TAG = { add: '+', drop: '\u2212', move: '\u2194' }

const MODES = [
  { key: 'look', label: 'Read' },
  { key: 'add', label: 'Add press' },
  { key: 'remove', label: 'Remove press' },
]
const HINTS = {
  look: 'Touch the chart and slide to read the time and speed. Touch a dashed amber line to see why a press is suggested.',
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
// segments: the GPS on-field spans (on the track's clock), drawn under the laps.
// checks: the open "check these" flags, drawn as markers; focus is { sec, n },
// a new n scrolls to sec. suggest: offer suggested presses. onResolve(keys):
// marks checks as checked, which accepting or dismissing a suggestion does to
// the checks near it.
// onSaved(): the host reloads the analysis after a save.
export default function PressEditor({ analysis, track, trackOffset = 0, activityId, blockStart, when, onSaved, segments = null, checks = [], focus = null, suggest = false, onResolve = null }) {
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
  const [verdicts, setVerdicts] = useState(analysis.suggestionVerdicts ?? [])
  const [lit, setLit] = useState(null)
  const chain = useRef(Promise.resolve())
  const stripRefs = useRef({})

  const start = recorded.length ? Math.max(0, Math.min(recorded[0], ...edits.add) - 10) : 0
  const bins = useMemo(
    () => speedBins(track.t, track.spd, start, blockEnd, trackOffset, BIN_SEC),
    [track, start, blockEnd, trackOffset],
  )
  const baseLaps = useMemo(() => lapsFor(currentPresses(recorded, { add: [], remove: [] }), blockEnd, half), [recorded, blockEnd, half])
  const presses = currentPresses(recorded, edits)
  const laps = lapsFor(presses, blockEnd, half)
  const rows = editRows(edits)
  const dismissed = useMemo(() => verdicts.filter((v) => v.verdict === 'dismissed').map((v) => v.key), [verdicts])
  const found = useMemo(
    () => (suggest ? suggestPresses({ presses, half, blockEnd, bins, binSec: BIN_SEC, start }) : []),
    // presses follows from recorded and edits
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [suggest, recorded, edits, half, blockEnd, bins, start],
  )
  const suggestions = useMemo(() => found.filter((g) => !dismissed.includes(g.key)), [found, dismissed])
  // The dismissed ones that would be showing now; a dismissal whose press has
  // since moved is kept as data but is not counted.
  const hidden = found.length - suggestions.length
  const litSuggestion = suggestions.find((g) => g.key === lit) ?? null
  const flags = checks.filter((c) => c.atSec != null && c.atSec >= start && c.atSec < blockEnd)
  const gpsSpans = segments?.filter((g) => g.onField).map((g) => ({ a: g.startSec - trackOffset, b: g.endSec - trackOffset })) ?? null
  const onField = (sec) => (gpsSpans ? gpsSpans.some((g) => sec >= g.a && sec < g.b) : null)

  // "Show on timeline" from a check: scroll to its row and read it out.
  useEffect(() => {
    if (!focus) return
    const c = checks.find((x) => x.atSec === focus.sec)
    const a = start + Math.floor((focus.sec - start) / STRIP_SEC) * STRIP_SEC
    stripRefs.current[a]?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    setLit(null)
    if (c) setReadout(describeCheck(c, when).title)
    // focus.n is the trigger
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.n])

  // Saves go one after another, each carrying the latest edits.
  function save(next) {
    setErr(null)
    chain.current = chain.current
      .then(() => setGameplayEdits(activityId, blockStart, next.add, next.remove))
      .then(() => onSaved?.())
      .catch((e) => setErr(e.message))
  }

  // What was done with the suggestions is saved the same way, and only when it
  // changed. The host reloads the analysis after edits, not after verdicts.
  function saveVerdicts(next) {
    setVerdicts(next)
    setErr(null)
    chain.current = chain.current
      .then(() => setGameplaySuggestions(activityId, blockStart, next))
      .catch((e) => setErr(e.message))
  }

  // nextVerdicts is given when the edit accepts suggestions or takes accepted
  // ones back: Undo restores the verdicts from before the edit, a row's own
  // Undo drops the one behind that row, and Reset drops them all.
  function change(next, said, nextVerdicts = verdicts) {
    if (!next || next === edits) return
    setPast((p) => [...p, { edits, verdicts }])
    setEdits(next)
    setReadout(said)
    save(next)
    if (nextVerdicts !== verdicts) saveVerdicts(nextVerdicts)
  }

  function undo() {
    const prev = past[past.length - 1]
    if (!prev) return
    setPast(past.slice(0, -1))
    setEdits(prev.edits)
    setReadout('Undid the last edit')
    save(prev.edits)
    if (prev.verdicts !== verdicts) saveVerdicts(prev.verdicts)
  }

  // The open checks within a lap's reach of a suggestion are dealt with once
  // it is accepted or dismissed, so they leave the list and the timeline.
  function resolveNear(list) {
    const secs = list.flatMap((g) => [g.sec, g.from]).filter((x) => x != null)
    const keys = checks.filter((c) => c.atSec != null && secs.some((x) => Math.abs(c.atSec - x) <= CHECK_REACH_SEC)).map((c) => c.key)
    if (keys.length) onResolve?.(keys)
  }

  function accept(g) {
    change(applySuggestion(edits, recorded, g), `Accepted: ${describeSuggestion(g)}`, withVerdicts(verdicts, [g], 'accepted'))
    resolveNear([g])
    setLit(null)
  }

  function acceptAll() {
    if (suggestions.length === 0) return
    change(suggestions.reduce((e, g) => applySuggestion(e, recorded, g), edits), `Accepted ${suggestions.length} suggested ${suggestions.length === 1 ? 'press' : 'presses'}`, withVerdicts(verdicts, suggestions, 'accepted'))
    resolveNear(suggestions)
    setLit(null)
  }

  function dismiss(g) {
    resolveNear([g])
    saveVerdicts(withVerdicts(verdicts, [g], 'dismissed'))
    setLit(null)
  }

  // Dismissed suggestions stay hidden on later visits; this brings them back
  // (and forgets the dismissal, so it is not counted against the suggester).
  function showDismissed() {
    const showing = found.filter((g) => dismissed.includes(g.key)).map((g) => g.key)
    saveVerdicts(verdicts.filter((v) => !(v.verdict === 'dismissed' && showing.includes(v.key))))
  }

  // Jump to the next suggestion after the one showing (or the first).
  function nextSuggestion() {
    if (suggestions.length === 0) return
    const after = litSuggestion ? suggestions.findIndex((g) => g.key === litSuggestion.key) + 1 : 0
    const g = suggestions[after % suggestions.length]
    setMode('look')
    setLit(g.key)
    setReadout(null)
    const a = start + Math.floor((g.sec - start) / STRIP_SEC) * STRIP_SEC
    stripRefs.current[a]?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
  }

  const describeSuggestion = (g) => {
    if (g.type === 'add') return `add a press at ${stamp(g.sec)}`
    if (g.type === 'drop') return `drop the press at ${stamp(g.sec)}`
    return `move the press at ${game(g.from)} to ${game(g.sec)}`
  }

  // What a touch at sec would do, for the live readout and on lifting.
  function aim(sec, reach) {
    const at = Math.round(sec)
    if (mode === 'look') {
      const v = bins[Math.floor((at - start) / BIN_SEC)] ?? 0
      const nearest = (list, get) => list.filter((x) => Math.abs(get(x) - at) <= reach).sort((x, y) => Math.abs(get(x) - at) - Math.abs(get(y) - at))[0]
      const sug = nearest(suggestions, (g) => g.sec)
      if (sug) return { at, sug, text: `Suggested: ${describeSuggestion(sug)}` }
      const check = nearest(flags, (c) => c.atSec)
      if (check) return { at, text: `${describeCheck(check, when).title}. ${describeCheck(check, when).detail}` }
      const gps = onField(at)
      return { at, text: `${stamp(at)} · ${v.toFixed(1)} m/s${gps == null ? '' : gps ? ' · GPS on field' : ' · GPS off field'}` }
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
    else if (mode === 'look') {
      const { sug, text } = aim(d.sec, d.reach)
      setLit(sug?.key ?? null)
      setReadout(text)
    }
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
          <button type="button" className="game-text-btn" disabled={isEmpty(edits)} onClick={() => change({ add: [], remove: [] }, 'Back to the laps as recorded', verdicts.filter((v) => v.verdict !== 'accepted'))}>Reset</button>
        </div>
      </div>
      <div className="pe-modes" role="group" aria-label="Tap to">
        {MODES.map((m) => (
          <button key={m.key} type="button" aria-pressed={mode === m.key} className={mode === m.key ? 'pe-on' : undefined} onClick={() => { setMode(m.key); setReadout(null) }}>
            {m.label}
          </button>
        ))}
      </div>
      {litSuggestion && mode === 'look' && !drag ? (
        <div className="pe-card" role="group" aria-label="Suggested press">
          <strong>{describeSuggestion(litSuggestion)[0].toUpperCase() + describeSuggestion(litSuggestion).slice(1)}</strong>
          <span>{SUGGESTION_TEXT[litSuggestion.why]}</span>
          <div className="pe-card-actions">
            <button type="button" className="pe-accept" onClick={() => accept(litSuggestion)}>Accept</button>
            <button type="button" className="game-text-btn" onClick={() => dismiss(litSuggestion)}>Dismiss</button>
            {suggestions.length > 1 && <button type="button" className="game-text-btn" onClick={nextSuggestion}>Next</button>}
            {suggestions.length > 1 && <button type="button" className="game-text-btn" onClick={acceptAll}>Accept all</button>}
          </div>
        </div>
      ) : (
        <>
          <p className="pe-read" aria-live="polite">{aimed?.text ?? readout ?? HINTS[mode]}</p>
          {suggest && (suggestions.length > 0 || hidden > 0) && (
            <div className="pe-sug-bar">
              {suggestions.length > 0 && <button type="button" className="pe-chip" onClick={nextSuggestion}>{suggestions.length} suggested {'\u25B6'}</button>}
              {suggestions.length > 0 && <button type="button" className="game-text-btn" onClick={acceptAll}>Accept all</button>}
              {hidden > 0 && <button type="button" className="game-text-btn" onClick={showDismissed}>Show {hidden} dismissed</button>}
            </div>
          )}
        </>
      )}
      </div>
      {err && <p className="error">{err}</p>}

      <div className="pe-legend">
        <span><i className="pe-sw pe-k-point" />point</span>
        <span><i className="pe-sw pe-k-half" />half time</span>
        <span><i className="pe-sw pe-k-short" />short press</span>
        <span><i className="pe-sw pe-fast" />over {HIGH_SPEED_MPS} m/s</span>
        {gpsSpans && <span><i className="pe-sw pe-gps" />GPS on field</span>}
        {flags.length > 0 && <span><i className="pe-sw pe-flag-sw" />to check</span>}
        {suggest && <span><i className="pe-sw pe-sug-sw" />suggested</span>}
      </div>

      {strips.map((a) => {
        const b = Math.min(blockEnd, a + STRIP_SEC)
        const x = (sec) => ((sec - a) / (b - a)) * 100
        const inStrip = laps.filter((l) => l.end > a && l.start < b)
        const shown = [...new Set([...recorded, ...edits.add])].filter((p) => p >= a && p < b)
        return (
          <div key={a} className="pe-strip" ref={(el) => { stripRefs.current[a] = el }}>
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
                {gpsSpans && <rect className="pe-gps-track" x="0" y={GPS_Y} width="100" height={GPS_H} />}
                {gpsSpans?.filter((g) => g.b > a && g.a < b).map((g) => (
                  <rect key={`gps${g.a}`} className="pe-gps" x={x(Math.max(g.a, a))} y={GPS_Y} width={x(Math.min(g.b, b)) - x(Math.max(g.a, a))} height={GPS_H} />
                ))}
                {bins.map((v, i) => {
                  const sec = start + i * BIN_SEC
                  if (sec < a || sec >= b || v <= 0.2) return null
                  const h = Math.min(v / SPEED_TOP_MPS, 1) * BARS_H
                  return <rect key={`bar${i}`} className={v >= HIGH_SPEED_MPS ? 'pe-fast' : 'pe-bar-slow'} x={x(sec)} y={100 - h} width={(BIN_SEC / (b - a)) * 100 + 0.15} height={h} />
                })}
                <line className="pe-guide" x1="0" x2="100" y1={100 - (HIGH_SPEED_MPS / SPEED_TOP_MPS) * BARS_H} y2={100 - (HIGH_SPEED_MPS / SPEED_TOP_MPS) * BARS_H} />
                {shown.map((p) => {
                  const added = edits.add.includes(p)
                  const dropped = edits.remove.includes(p)
                  const aimedAt = aimed?.target === p
                  return <line key={`line${p}`} className={`${added ? 'pe-press pe-press-add' : dropped ? 'pe-press pe-press-drop' : 'pe-press'}${aimedAt ? ' pe-press-aim' : ''}`} x1={x(p)} x2={x(p)} y1="0" y2="100" />
                })}
                {suggestions.filter((g) => (g.sec >= a && g.sec < b) || (g.from >= a && g.from < b)).map((g) => (
                  <g key={`sug${g.key}`}>
                    <line className={`pe-sug${lit === g.key ? ' pe-sug-lit' : ''}`} x1={x(g.sec)} x2={x(g.sec)} y1="0" y2="100" />
                    {g.from != null && g.from >= a && g.from < b && g.sec >= a && g.sec < b && <line className="pe-sug-arrow" x1={x(g.from)} x2={x(g.sec)} y1={BAND_PCT + 2} y2={BAND_PCT + 2} />}
                  </g>
                ))}
              </svg>
              {gpsSpans && <span className="pe-gps-label" aria-hidden="true">GPS</span>}
              {flags.filter((c) => c.atSec >= a && c.atSec < b).map((c) => (
                <span key={`flag${c.key}`} className="pe-flag" style={{ left: `${x(c.atSec)}%` }} aria-hidden="true" />
              ))}
              {suggestions.filter((g) => g.sec >= a && g.sec < b).map((g) => (
                <span key={`tag${g.key}`} className={`pe-sug-tag${lit === g.key ? ' pe-sug-tag-lit' : ''}`} style={{ left: `${x(g.sec)}%` }} aria-hidden="true">{SUGGESTION_TAG[g.type]}</span>
              ))}
              {inStrip.filter((l) => l.kind === 'point' && l.end - l.start >= 40 && l.end <= b + 1 && l.start >= a - 1).map((l) => (
                <span key={`lap${l.start}`} className="pe-lap-label" style={{ left: `${x(l.start)}%` }}>{formatElapsed(l.end - l.start)}</span>
              ))}
              {shown.sort((a1, b1) => a1 - b1).map((p, i, all) => (
                <span key={`press${p}`} className={`pe-press-label${edits.add.includes(p) ? ' pe-label-add' : edits.remove.includes(p) ? ' pe-label-drop' : ''}`} style={{ left: `${x(p)}%`, top: 38 + 11 * labelRow(all, i) }}>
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
              <button type="button" className="game-text-btn" onClick={() => change(withoutEdit(edits, r), 'Undid that edit', verdictsWithoutEdit(verdicts, r))}>Undo</button>
            </li>
          ))}
        </ul>
      )}
      <p className="game-method-note">Changing a press is a drop then an add. The first lap is the line-up.</p>
    </section>
  )
}
