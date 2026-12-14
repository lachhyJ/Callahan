import { useState } from 'react'
import { setGameplayChecked, setGameplayNotes } from '../api/client'
import { formatElapsed } from '../utils/sessionHeartRate'
import { metresPerMin, standouts, summary } from '../utils/gameplayPoints'
import { describeCheck, findChecks } from '../utils/gameplayChecks'
import PressEditor from './PressEditor'

const METRICS = [
  { key: 'fast', label: 'Fast m', unit: 'fast m', pick: (p) => Math.round(p.highSpeedM) },
  { key: 'pace', label: 'm per min', unit: 'm/min', pick: metresPerMin },
  { key: 'hr', label: 'Heart rate', unit: 'bpm', pick: (p) => p.avgHr },
]

const LAP_NAMES = { rest: 'Rest', short: 'Short press', half: 'Half time', point: 'Point' }
// Laps shown before "Show all", when nothing is flagged.
const LAPS_PREVIEW = 5

function Toggle({ label, options, value, onChange }) {
  return (
    <div className={`mode-toggle${options.length === 3 ? ' mode-toggle-3' : ''}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.key} type="button" aria-pressed={o.key === value}
          className={`mode-toggle-btn mode-toggle-btn-compact${o.key === value ? ' mode-toggle-btn-on' : ''}`}
          onClick={() => onChange(o.key)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

function Bars({ points, metric, selected, onSelect }) {
  const values = points.map(metric.pick)
  const max = Math.max(1, ...values.map((v) => v ?? 0))
  return (
    <div className="game-bars">
      {points.map((p, i) => (
        <button key={p.startSec} type="button" className={`game-bar${i === selected ? ' game-bar-on' : ''}`}
          aria-label={`Point ${i + 1}, ${values[i] ?? 'no'} ${metric.unit}`} aria-pressed={i === selected} onClick={() => onSelect(i)}>
          <span className="game-bar-track"><span className="game-bar-fill" style={{ height: `${((values[i] ?? 0) / max) * 100}%` }} /></span>
          <span>{i + 1}</span>
        </button>
      ))}
    </div>
  )
}

function PointDetail({ point, number, when }) {
  return (
    <div className="gp-readout">
      <strong>Point {number}</strong> · {when(point.startSec)}{point.secondHalf ? ' · second half' : ''}
      <dl className="game-list-detail">
        {[
          ['Length', formatElapsed(point.durationSec)],
          ['Rest before', formatElapsed(point.restSec)],
          ['Distance', `${Math.round(point.distanceM)} m`],
          ['m per min', metresPerMin(point)],
          ['Fast m', Math.round(point.highSpeedM)],
          ['Avg HR', point.avgHr ?? '–'],
        ].map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
    </div>
  )
}

function GameTab({ analysis, scoreTotal, when, children }) {
  const { points } = analysis
  const [metricKey, setMetricKey] = useState('fast')
  const totals = summary(points)
  const out = standouts(points)
  const [picked, setPicked] = useState(null)
  const metrics = METRICS.filter((m) => m.key !== 'hr' || analysis.laps.some((l) => l.avgHr != null))
  const metric = metrics.find((m) => m.key === metricKey) ?? metrics[0]
  const selected = picked ?? out?.hardest ?? null

  if (points.length === 0) {
    return <p className="game-method-note">No points: this block needs lap presses between points.</p>
  }

  return (
    <>
      <p className="gp-headline">
        {totals.count}{scoreTotal != null ? ` of ${scoreTotal}` : ''} {totals.count === 1 ? 'point' : 'points'} · {Math.round(totals.liveSec / 60)} min live play
      </p>
      <div className="stat-grid">
        <div className="stat-card">
          <span className="stat-label">Points played</span>
          <span className="stat-value">{totals.count}{scoreTotal != null && <span className="stat-denominator"> / {scoreTotal}</span>}</span>
        </div>
        <div className="stat-card"><span className="stat-label">Live play</span><span className="stat-value">{Math.round(totals.liveSec / 60)} min</span></div>
        <div className="stat-card"><span className="stat-label">Distance in play</span><span className="stat-value">{(totals.distanceM / 1000).toFixed(1)} km</span></div>
        <div className="stat-card"><span className="stat-label">m per min</span><span className="stat-value">{totals.metresPerMin}</span></div>
        <div className="stat-card"><span className="stat-label">Fast m</span><span className="stat-value">{totals.highSpeedM}</span></div>
        {totals.avgHr != null && (
          <div className="stat-card"><span className="stat-label">Avg HR in play</span><span className="stat-value">{totals.avgHr} bpm</span></div>
        )}
      </div>

      <section>
        <h2 className="trend-chart-title">Point by point</h2>
        <Toggle label="Figure" options={metrics} value={metric.key} onChange={setMetricKey} />
        <Bars points={points} metric={metric} selected={selected} onSelect={setPicked} />
        <div className="gp-pills">
          <button type="button" className="gp-pill" onClick={() => setPicked(out.longest)}>Longest · point {out.longest + 1}</button>
          <button type="button" className="gp-pill" onClick={() => setPicked(out.hardest)}>Hardest · point {out.hardest + 1}</button>
        </div>
        {selected != null && <PointDetail point={points[selected]} number={selected + 1} when={when} />}
      </section>
      {children}
    </>
  )
}

function Check({ check, checked, busy, when, onShow, onToggle }) {
  const { title, detail } = describeCheck(check, when)
  return (
    <li className={`gp-check${checked ? ' gp-check-done' : ''}`}>
      <strong>{title}</strong>
      <span>{detail}</span>
      <span className="gp-check-actions">
        {check.atSec != null && <button type="button" className="activity-classify-btn" onClick={onShow}>Show on timeline</button>}
        <button type="button" className="activity-classify-btn" disabled={busy} onClick={onToggle}>{checked ? 'Undo' : 'Mark checked'}</button>
      </span>
    </li>
  )
}

function Notes({ saved, onSave }) {
  const [draft, setDraft] = useState(saved ?? '')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState(null)
  const dirty = draft.trim() !== (saved ?? '')

  async function save() {
    setSaving(true)
    setErr(null)
    try {
      await onSave(draft.trim())
    } catch (e) {
      setErr(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <section>
      <h2 className="trend-chart-title">What I think happened</h2>
      <textarea
        className="game-reflection-input"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="A press I missed, a point I sat out, which lap is wrong…"
        aria-label="What I think happened"
        maxLength={4000}
      />
      <div className="game-score-row">
        <button type="button" className="activity-classify-btn gp-save" onClick={save} disabled={!dirty || saving}>
          {saving ? 'Saving…' : dirty ? 'Save' : saved ? 'Saved' : 'Save'}
        </button>
        {err && <span className="error">{err}</span>}
      </div>
      <p className="game-method-note">Only you see this. It stays with the analysis, so it is there when a press needs fixing.</p>
    </section>
  )
}

function DetailTab({ analysis, checks, gps, scoreTotal, offset, when, activityId, blockStart, onChange, onReload, track, settings, suggest }) {
  const { points, laps } = analysis
  const [focus, setFocus] = useState(null)
  const [showAll, setShowAll] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const checkedKeys = analysis.checkedFlags ?? []
  const open = checks.filter((c) => !checkedKeys.includes(c.key))
  const closed = checks.filter((c) => checkedKeys.includes(c.key))
  const numberOf = new Map(points.map((p, i) => [p.startSec, i + 1]))
  const totals = summary(points)

  async function resolve(keys) {
    const next = [...new Set([...checkedKeys, ...keys])]
    if (next.length === checkedKeys.length) return
    try {
      await setGameplayChecked(activityId, blockStart, next)
      // Reload rather than patch: an edit saved a moment ago may have changed
      // the laps, and a patch built from this render's analysis would undo it.
      if (onReload) await onReload()
      else onChange({ ...analysis, checkedFlags: next })
    } catch (e) {
      setErr(e.message)
    }
  }

  async function toggle(key) {
    setBusy(true)
    setErr(null)
    const next = checkedKeys.includes(key) ? checkedKeys.filter((k) => k !== key) : [...checkedKeys, key]
    try {
      await setGameplayChecked(activityId, blockStart, next)
      onChange({ ...analysis, checkedFlags: next })
    } catch (e) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  async function saveNotes(notes) {
    await setGameplayNotes(activityId, blockStart, notes)
    onChange({ ...analysis, notes: notes || null })
  }

  const flaggedLap = (lap) => open.some((c) => c.atSec != null && c.atSec >= lap.startSec && c.atSec < lap.startSec + lap.durationSec)
  const flagged = laps.filter(flaggedLap)
  const shown = showAll ? laps : flagged.length > 0 ? flagged : laps.slice(0, LAPS_PREVIEW)
  const half = laps.filter((l) => l.kind === 'half').length
  const short = laps.filter((l) => l.kind === 'short').length
  const lapsLine = [`${laps.length}`, half && `${half} half time`, short && `${short} short ${short === 1 ? 'press' : 'presses'} ignored`].filter(Boolean).join(' · ')
  const edits = analysis.editsAdded || analysis.editsRemoved
    ? `${analysis.editsAdded} added, ${analysis.editsRemoved} removed`
    : 'none'
  const mismatch = (key) => checks.some((c) => c.key === key) && !checkedKeys.includes(key)

  return (
    <>
      <section>
        <h2 className="trend-chart-title">Do the counts agree?</h2>
        <table className="gp-counts">
          <tbody>
            <tr><td>Points from your presses</td><td>{points.length}</td></tr>
            {gps?.pointsPlayed != null && (
              <tr><td>Points from GPS</td><td className={mismatch('count') ? 'gp-warn' : undefined}>{gps.pointsPlayed}</td></tr>
            )}
            {scoreTotal != null && (
              <tr><td>Final score total</td><td className={mismatch('over') ? 'gp-warn' : undefined}>{scoreTotal}</td></tr>
            )}
            <tr><td>Laps recorded</td><td>{lapsLine}</td></tr>
            {totals.typicalRestSec != null && <tr><td>Typical rest</td><td>{formatElapsed(totals.typicalRestSec)}</td></tr>}
            <tr><td>Press edits applied</td><td>{edits}</td></tr>
          </tbody>
        </table>
      </section>

      <section>
        <h2 className="trend-chart-title">Check these{open.length > 0 && <span className="gp-count-note"> · {open.length} open</span>}</h2>
        {checks.length === 0 && <p className="game-method-note">Nothing looks off: the presses alternate cleanly and no point is unusually long.</p>}
        {open.length === 0 && checks.length > 0 && <p className="game-method-note">All checked.</p>}
        <ul className="gp-checks">
          {[...open, ...closed].map((c) => (
            <Check
              key={c.key}
              check={c}
              checked={checkedKeys.includes(c.key)}
              busy={busy}
              when={when}
              onShow={() => setFocus({ sec: c.atSec, n: (focus?.n ?? 0) + 1 })}
              onToggle={() => toggle(c.key)}
            />
          ))}
        </ul>
        {err && <p className="error">{err}</p>}
      </section>

      {track && analysis.recordedPresses && (
        <PressEditor
          key={`editor${blockStart}`}
          analysis={analysis} track={track} trackOffset={offset} activityId={activityId}
          blockStart={blockStart} when={when} onSaved={onReload}
          segments={gps?.timeline?.segments ?? null} checks={open} focus={focus} suggest={suggest} onResolve={resolve}
        />
      )}

      <section>
        <h2 className="trend-chart-title">Every lap</h2>
        <ul className="game-list">
          <li aria-hidden="true">
            <div className="game-list-row game-list-quiet"><span>Lap</span><span>Start</span><span>Length</span><span>Fast m</span></div>
          </li>
          {shown.map((l) => (
            <li key={l.startSec} className={flaggedLap(l) ? 'gp-lap-flagged' : undefined}>
              <div className={`game-list-row${l.kind === 'point' ? '' : ' game-list-quiet'}`}>
                <span>{l.kind === 'point' && <span className="club-blocks-number">{numberOf.get(l.startSec)}</span>} {LAP_NAMES[l.kind] ?? l.kind}</span>
                <span>{when(l.startSec)}</span>
                <span>{formatElapsed(l.durationSec)}</span>
                <span>{Math.round(l.highSpeedM)}</span>
              </div>
            </li>
          ))}
        </ul>
        {laps.length > shown.length || showAll ? (
          <button type="button" className="game-text-btn" onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Show fewer laps' : `Show all ${laps.length} laps`}
          </button>
        ) : null}
        <p className="game-method-note">The first lap is the line-up. A short press is under 20 s in a point's place, and isn't counted.</p>
      </section>

      <Notes key={blockStart} saved={analysis.notes} onSave={saveNotes} />

      <section>
        <h2 className="trend-chart-title">How this was measured</h2>
        <p className="game-method-note">
          Points come from the lap presses. Fast m is distance run above 5.5 m/s.
          {gps?.note && ` ${gps.note}`}
        </p>
        {settings}
      </section>
    </>
  )
}

// The analysis of one gameplay block, in two tabs: Game, which says what
// happened and grades nothing, and Detail, for working out what really
// happened (missed presses, counts that disagree, the player's own notes).
// Hosted by the game page and by the club session's gameplay page.
//
// analysis: the block's GameplayAnalysisDto. when(sec): a moment in the game as
// words. gps: { pointsPlayed, timeline, note } for a game, else null. offset:
// seconds the GPS track's clock runs behind the activity's. gameTab: extra
// sections under the Game tab (reflections). settings: host buttons at the
// foot of Detail. onChange(next): the host stores the updated analysis.
// track: { t, spd } from the stream, for the press editor; onReload(): the
// host fetches the analysis again after press edits are saved. suggest: offer
// suggested presses (for games, not training blocks).
export default function GameplayBody({
  analysis, activityId, blockStart, when, gps = null, scoreTotal = null, offset = 0, gameTab = null, settings = null, onChange,
  track = null, onReload = null, initialTab = 'game', suggest = false,
}) {
  const [tab, setTab] = useState(initialTab)
  const checks = findChecks({ analysis, gpsPoints: gps?.pointsPlayed ?? null, scoreTotal })
  const openCount = checks.filter((c) => !(analysis.checkedFlags ?? []).includes(c.key)).length

  return (
    <>
      <div className="gp-tabs" role="tablist" aria-label="Gameplay analysis">
        <button type="button" role="tab" id="gp-tab-game" aria-selected={tab === 'game'} aria-controls="gp-panel" onClick={() => setTab('game')}>Game</button>
        <button type="button" role="tab" id="gp-tab-detail" aria-selected={tab === 'detail'} aria-controls="gp-panel" onClick={() => setTab('detail')}>
          Detail{openCount > 0 && <span className="gp-badge" aria-label={`${openCount} to check`}>{openCount}</span>}
        </button>
      </div>
      <div className="gp-panel" role="tabpanel" id="gp-panel" aria-labelledby={`gp-tab-${tab}`}>
        {tab === 'game' ? (
          <GameTab analysis={analysis} scoreTotal={scoreTotal} when={when}>{gameTab}</GameTab>
        ) : (
          <DetailTab
            analysis={analysis} checks={checks} gps={gps} scoreTotal={scoreTotal} offset={offset} when={when}
            activityId={activityId} blockStart={blockStart} onChange={onChange} onReload={onReload} track={track} settings={settings} suggest={suggest}
          />
        )}
      </div>
    </>
  )
}
