import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { getClubSession, getClubSessionStream, setGameplayAnalysis, setGameplayWarningsHidden } from '../api/client'
import { formatDateLong, formatTimeOfDay } from '../dateUtils'
import { formatElapsed } from '../utils/sessionHeartRate'
import { halves, metresPerMin, restComparison, standouts, summary, withWarnings } from '../utils/gameplayPoints'

const METRICS = [
  { key: 'fast', label: 'Fast m', unit: 'fast m', pick: (p) => Math.round(p.highSpeedM) },
  { key: 'pace', label: 'm per min', unit: 'm/min', pick: metresPerMin },
  { key: 'hr', label: 'Heart rate', unit: 'bpm', pick: (p) => p.avgHr },
]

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

function Bars({ points, metric }) {
  const [picked, setPicked] = useState(null)
  const values = points.map(metric.pick)
  const max = Math.max(1, ...values.map((v) => v ?? 0))
  const best = values.indexOf(Math.max(...values.map((v) => v ?? 0)))
  const shown = picked ?? best
  return (
    <>
      <p className="game-bars-readout">
        {shown >= 0 && values[shown] != null
          ? `${picked == null ? 'Highest: point' : 'Point'} ${shown + 1}, ${values[shown]} ${metric.unit}`
          : `Point ${shown + 1}: no reading`}
      </p>
      <div className="game-bars">
        {points.map((p, i) => (
          <button key={p.startSec} type="button" className={`game-bar${i === shown ? ' game-bar-on' : ''}`}
            aria-label={`Point ${i + 1}, ${values[i] ?? 'no'} ${metric.unit}`} onClick={() => setPicked(i)}>
            <span className="game-bar-track"><span className="game-bar-fill" style={{ height: `${((values[i] ?? 0) / max) * 100}%` }} /></span>
            <span>{i + 1}</span>
          </button>
        ))}
      </div>
    </>
  )
}

function Findings({ points }) {
  const split = halves(points)
  const out = standouts(points)
  const rests = restComparison(points)
  const verdicts = { faded: 'Pace faded', held: 'Pace held', 'picked up': 'Pace picked up' }
  return (
    <ul className="game-lines">
      {split && (
        <li>
          <strong>{verdicts[split.verdict]}:</strong> {split.first.metresPerMin} → {split.second.metresPerMin} m/min, {split.marked ? 'first half to second' : 'first half of points to second'}. Fast m a point {split.first.fastPerPoint} → {split.second.fastPerPoint}.
        </li>
      )}
      {out && (
        <li>
          <strong>Longest:</strong> point {out.longest + 1}, {formatElapsed(points[out.longest].durationSec)}.{' '}
          <strong>Hardest:</strong> point {out.hardest + 1}, {Math.round(points[out.hardest].highSpeedM)} fast m.
        </li>
      )}
      {rests && (
        <li>
          <strong>After rests of about {formatElapsed(rests.longer.restSec)}:</strong> {rests.longer.fastPerPoint} fast m a point, {rests.longer.metresPerMin} m/min ({rests.longer.count} points).<br />
          <strong>After about {formatElapsed(rests.shorter.restSec)}:</strong> {rests.shorter.fastPerPoint} fast m a point, {rests.shorter.metresPerMin} m/min ({rests.shorter.count} points).<br />
          Too few points to say rest made the difference.
        </li>
      )}
    </ul>
  )
}

function PointRow({ point, number, when, metric }) {
  const [open, setOpen] = useState(false)
  return (
    <li>
      <button type="button" className="game-list-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{number}</span>
        <span>{when(point.startSec)}</span>
        <span>{formatElapsed(point.durationSec)}</span>
        <span>{metric.pick(point) ?? '–'}</span>
      </button>
      {open && (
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
      )}
    </li>
  )
}

export default function GameplayPage() {
  const { sessionId, blockStart } = useParams()
  const navigate = useNavigate()
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [metricKey, setMetricKey] = useState('fast')
  const [view, setView] = useState('points')

  useEffect(() => {
    let stale = false
    setData(null)
    setError(null)
    Promise.all([getClubSession(sessionId), getClubSessionStream(sessionId)])
      .then(([session, stream]) => {
        if (stale) return
        const block = stream?.blocks?.find((b) => String(b.blockStartSeconds) === blockStart)
        setData({ session, analysis: block?.analysis ?? null })
      })
      .catch((err) => { if (!stale) setError(err.message) })
    return () => { stale = true }
  }, [sessionId, blockStart])

  if (!data) return <main className="page">{error ? <p className="error">{error}</p> : <p>Loading…</p>}</main>

  const { session, analysis } = data
  const title = (
    <>
      <p className="session-date">{formatDateLong(session.date)} · {session.title?.trim() || 'Club Training'}</p>
      <h1 className="game-title">Gameplay</h1>
    </>
  )
  if (!analysis) return <main className="page">{title}<p>This block isn't being analysed. Open it from the session page.</p></main>

  const { points, flags, laps, warningsHidden } = analysis
  // The clock time if known, else time into the session.
  const when = (sec) => session.startTimeLocal
    ? formatTimeOfDay(new Date(new Date(session.startTimeLocal).getTime() + sec * 1000))
    : formatElapsed(sec)

  async function run(action) {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const toggleWarnings = () => run(async () => {
    await setGameplayWarningsHidden(sessionId, !warningsHidden)
    setData({ session, analysis: { ...analysis, warningsHidden: !warningsHidden } })
  })

  const hideAnalysis = () => run(async () => {
    await setGameplayAnalysis(sessionId, Number(blockStart), false)
    if (window.history.state?.idx > 0) navigate(-1)
    else navigate(`/club-sessions/${sessionId}`, { replace: true })
  })

  const metrics = METRICS.filter((m) => m.key !== 'hr' || laps.some((l) => l.avgHr != null))
  const metric = metrics.find((m) => m.key === metricKey) ?? metrics[0]
  const totals = summary(points)
  const numberOf = new Map(points.map((p, i) => [p.startSec, i + 1]))
  // The points list gets a half-time line too, so the two halves read apart.
  const listed = view === 'points'
    ? [...points, ...laps.filter((l) => l.kind === 'half')].sort((a, b) => a.startSec - b.startSec)
    : laps
  const rows = withWarnings(listed, warningsHidden ? [] : flags)
  const lapName = (lap) => lap.kind === 'rest' ? 'Rest' : lap.kind === 'short' ? 'Short press' : lap.kind === 'half' ? 'Half time' : 'Point'

  return (
    <main className="page">
      {title}

      {points.length === 0 ? (
        <p className="game-method-note">No points: this block needs lap presses between points.</p>
      ) : (
        <>
          <div className="stat-grid">
            <div className="stat-card"><span className="stat-label">Points played</span><span className="stat-value">{totals.count}</span></div>
            <div className="stat-card">
              <span className="stat-label">Live time</span>
              <span className="stat-value">{Math.round(totals.liveSec / 60)} min</span>
              <span className="stat-label">{(totals.distanceM / 1000).toFixed(1)} km</span>
            </div>
            <div className="stat-card"><span className="stat-label">m per min</span><span className="stat-value">{totals.metresPerMin}</span></div>
            {totals.typicalRestSec != null && (
              <div className="stat-card"><span className="stat-label">Typical rest</span><span className="stat-value">{formatElapsed(totals.typicalRestSec)}</span></div>
            )}
          </div>

          <section>
            <h2 className="trend-chart-title">Point by point</h2>
            <Toggle label="Figure" options={metrics} value={metric.key} onChange={setMetricKey} />
            <Bars points={points} metric={metric} />
            <Findings points={points} />
          </section>
        </>
      )}

      <section>
        <Toggle label="List" options={[{ key: 'points', label: 'Points' }, { key: 'laps', label: 'All laps' }]} value={view} onChange={setView} />
        {flags.length > 0 && (
          <button type="button" className="game-text-btn" disabled={busy} onClick={toggleWarnings}>
            {warningsHidden ? 'Show warnings' : 'Hide warnings'}
          </button>
        )}
        <ul className="game-list">
          <li aria-hidden="true">
            <div className="game-list-row game-list-quiet">
              <span>{view === 'points' ? 'Point' : 'Lap'}</span><span>Start</span><span>Length</span><span>{metric.unit}</span>
            </div>
          </li>
          {rows.map(({ row, warning }) => {
            if (warning) {
              return (
                <li key={`w${warning.atSec}`} className="game-warning">
                  Hard running in a rest, up to {warning.mps.toFixed(1)} m/s at {when(warning.atSec)}. A press may be late or missing.
                </li>
              )
            }
            if (view === 'points' && row.kind === 'half') {
              return (
                <li key={row.startSec}>
                  <div className="game-list-row game-list-quiet">
                    <span>Half time</span><span>{when(row.startSec)}</span><span>{formatElapsed(row.durationSec)}</span><span />
                  </div>
                </li>
              )
            }
            if (view === 'points') {
              return <PointRow key={row.startSec} point={row} number={numberOf.get(row.startSec)} when={when} metric={metric} />
            }
            return (
              <li key={row.startSec}>
                <div className={`game-list-row${row.kind === 'point' ? '' : ' game-list-quiet'}`}>
                  <span>{row.kind === 'point' && <span className="club-blocks-number">{numberOf.get(row.startSec)}</span>} {lapName(row)}</span>
                  <span>{when(row.startSec)}</span>
                  <span>{formatElapsed(row.durationSec)}</span>
                  <span>{metric.pick(row) ?? '–'}</span>
                </div>
              </li>
            )
          })}
        </ul>
        {view === 'laps' && <p className="game-method-note">The first lap is the line-up. A short press is under 20 s in a point's place, and isn't counted.</p>}
      </section>

      {error && <p className="error">{error}</p>}
      <button type="button" className="game-text-btn" disabled={busy} onClick={hideAnalysis}>Hide gameplay analysis</button>
      <p className="game-method-note">Points come from the lap presses. Fast m is distance run above 5.5 m/s.</p>
    </main>
  )
}
