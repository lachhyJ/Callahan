import { useCallback, useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { getActivity, getActivityFieldTimeline, getClubSessionStream, getTournaments, setGameplayAnalysis, updateActivityReflection, updateActivityScore, updateActivityTournament, updateWarmupRecorded } from '../api/client'
import { activityLabel } from '../utils/activityLabel'
import { formatClock } from '../utils/format'
import { formatDateLong, formatTimeOfDay } from '../dateUtils'
import FieldTimeline from '../components/FieldTimeline'
import FieldSplitBar from '../components/FieldSplitBar'
import GarminNameEditor from '../components/GarminNameEditor'
import GameplayBody from '../components/GameplayBody'
import OpponentLine from '../components/OpponentLine'
import { gameHeading } from '../utils/gameFigures'

// How each LapFieldClassifier.Method value should read to someone who isn't
// the one who built it — the honesty line under the stats, since
// GeometryFromLaps has never run on real data yet (see backend/decisions).
const METHOD_LABELS = {
  LabelledFromGarmin: 'from Garmin’s own structured-run labels',
  GeometryNoLaps: 'from GPS geometry',
  GeometryFromLaps: 'from lap presses + GPS geometry',
  NoTrack: 'no GPS track synced yet',
}

// The game's own name as the heading, with category and duration moved up
// into the date line so a long opponent name wraps on its own. Garmin's
// "<City> Ultimate Disc" auto-title isn't a name, so it falls back.
function gameTitle(activity) {
  const duration = formatClock(activity.durationSeconds)
  if (activity.type !== 'Ultimate') return { heading: activityLabel(activity), meta: [] }
  let name = activity.notes?.trim() || null
  if (name && /ultimate disc$/i.test(name)) name = null
  const category = activity.activitySessionTypeName
  if (!name) return { heading: category ?? 'Ultimate', meta: [duration] }
  const showCategory = category && category.toLowerCase() !== name.toLowerCase()
  return { heading: name, meta: showCategory ? [category, duration] : [duration] }
}

export default function UltimateGameDetailPage() {
  const { activityId } = useParams()
  const [searchParams] = useSearchParams()
  const [activity, setActivity] = useState(null)
  const [timeline, setTimeline] = useState(null)
  // The watch app's blocks for this recording (and any point analysis of them), or null.
  const [stream, setStream] = useState(null)
  const [analysisError, setAnalysisError] = useState(null)
  const [error, setError] = useState(null)
  const [tournaments, setTournaments] = useState(null)
  const [pickerOpen, setPickerOpen] = useState(false)

  useEffect(() => {
    setActivity(null)
    setTimeline(null)
    setStream(null)
    setError(null)
    getActivity(activityId).then(setActivity).catch((err) => setError(err.message))
  }, [activityId])

  // Also its own silent effect: games recorded on the watch app have point-by-point
  // analysis; older ones have no blocks (or a 404 here) and keep the totals view.
  // The route is the club session one, since the analysis belongs to the blocks.
  const loadStream = useCallback(() => {
    getClubSessionStream(activityId).then(setStream).catch(() => {})
  }, [activityId])
  const isUltimate = activity?.type === 'Ultimate'
  useEffect(() => {
    if (isUltimate) loadStream()
  }, [isUltimate, loadStream])

  // Own effect, silent catch — the timeline is a spot-check extra, never
  // allowed to block or blank the aggregate stats above it.
  useEffect(() => {
    if (!activity || activity.onFieldSeconds == null) return
    getActivityFieldTimeline(activityId).then(setTimeline).catch(() => {})
  }, [activity, activityId])

  // Only fetched when the picker is opened, not on every page load - the
  // tournament list is small but there's no reason to pull it for a page
  // view that never touches it.
  function openPicker() {
    setPickerOpen(true)
    if (!tournaments) getTournaments().then(setTournaments).catch(() => {})
  }

  async function handleSelectTournament(tournamentId) {
    setPickerOpen(false)
    const updated = await updateActivityTournament(activityId, tournamentId)
    setActivity(updated)
  }

  if (error) {
    return (
      <main className="page">
        <p className="error">{error}</p>
      </main>
    )
  }

  if (!activity) {
    return (
      <main className="page">
        <p>Loading activity…</p>
      </main>
    )
  }

  const hasFieldData = activity.onFieldSeconds != null
  // "Live play" = on-field time inside a detected point. FieldSplitBar shows
  // it against everything else (between-points, subbing on, off field) as one
  // "not live" remainder.
  const liveSeconds = hasFieldData ? (activity.livePlaySeconds ?? 0) : 0
  const livePerPoint = hasFieldData && activity.pointsPlayed && liveSeconds
    ? (liveSeconds / 60 / activity.pointsPlayed).toFixed(1)
    : null
  // Once the final score is in, "points played" can show a real denominator.
  const totalGamePoints = activity.finalScoreFor != null && activity.finalScoreAgainst != null
    ? activity.finalScoreFor + activity.finalScoreAgainst
    : null
  // Impossible: you can't play more points than the game had. A hard signal
  // the point counter over-counted this game.
  const pointsOverFinalScore = totalGamePoints != null && activity.pointsPlayed != null
    && activity.pointsPlayed > totalGamePoints
  const title = gameTitle(activity)

  // The gameplay block to show point by point: the one with the most points.
  const gameplayBlocks = stream?.blocks?.filter((b) => b.kind === 'gameplay') ?? []
  const analysed = gameplayBlocks.filter((b) => b.analysis).sort((a, b) => b.analysis.points.length - a.analysis.points.length)[0] ?? null
  const switchedOff = analysed == null ? gameplayBlocks[0] ?? null : null
  // The GPS track's clock starts this long after the activity's.
  const trackOffset = Math.max(0, stream?.laps?.[0]?.startSec ?? 0)
  const when = (sec) => activity.startTimeLocal
    ? formatTimeOfDay(new Date(new Date(activity.startTimeLocal).getTime() + sec * 1000))
    : formatClock(sec)

  async function setAnalysisOn(block, on) {
    setAnalysisError(null)
    try {
      await setGameplayAnalysis(activityId, block.blockStartSeconds, on)
      loadStream()
    } catch (err) {
      setAnalysisError(err.message)
    }
  }

  return (
    <main className="page">
      <p className="session-date">
        {[
          formatDateLong(activity.date),
          activity.startTimeLocal && formatTimeOfDay(activity.startTimeLocal),
          ...title.meta,
        ].filter(Boolean).join(' · ')}
      </p>
      <h1 className="game-title">{gameHeading(activity) ?? title.heading}</h1>
      {activity.source === 'Garmin' && (
        <GarminNameEditor key={`${activity.id}-${activity.notes}-${activity.garminNamePending}`} activityId={activity.id} name={activity.notes} pending={activity.garminNamePending} />
      )}
      {activity.type === 'Ultimate' && activity.activitySessionTypeName === 'Game' && (
        <OpponentLine key={activity.id} activity={activity} onSaved={setActivity} />
      )}

      {activity.type === 'Ultimate' && (
        <div className="game-meta-row">
        <span className="activity-classify">
          {activity.tournamentId ? (
            <Link to={`/tournaments/${activity.tournamentId}`} className="activity-classify-link">{activity.tournamentName}</Link>
          ) : (
            <span className="activity-classify-teaser">No tournament</span>
          )}
          <button type="button" className="activity-classify-btn" onClick={openPicker}>
            {activity.tournamentId ? 'Change' : 'Set tournament'}
          </button>
          {pickerOpen && (
            <>
              <div className="picker-backdrop" onClick={() => setPickerOpen(false)} />
              <div className="set-type-menu">
                {tournaments === null && <span className="picker-menu-note">Loading…</span>}
                {tournaments?.length === 0 && <span className="picker-menu-note">No tournaments yet</span>}
                {tournaments?.map((t) => (
                  <button key={t.id} type="button" onClick={() => handleSelectTournament(t.id)}>
                    {t.name}
                  </button>
                ))}
                {activity.tournamentId && (
                  <button type="button" className="remove-option" onClick={() => handleSelectTournament(null)}>
                    Clear
                  </button>
                )}
              </div>
            </>
          )}
        </span>
        <ScoreLine activity={activity} onSaved={setActivity} />
        </div>
      )}

      {analysed ? (
        <GameplayBody
          analysis={analysed.analysis}
          activityId={activity.id}
          blockStart={analysed.blockStartSeconds}
          initialTab={searchParams.get('tab') === 'detail' ? 'detail' : 'game'}
          when={when}
          offset={trackOffset}
          track={stream?.t ? { t: stream.t, spd: stream.spd } : null}
          onReload={loadStream}
          suggest
          scoreTotal={totalGamePoints}
          gps={hasFieldData ? {
            pointsPlayed: activity.pointsPlayed,
            timeline,
            note: [
              activity.lapClassifierMethod && `GPS points computed ${METHOD_LABELS[activity.lapClassifierMethod] ?? activity.lapClassifierMethod}`,
              activity.trackSampleCount > 0 && `${activity.trackSampleCount} GPS samples`,
            ].filter(Boolean).join(' · ') + '.',
          } : null}
          onChange={(next) => setStream((cur) => ({ ...cur, blocks: cur.blocks.map((b) => (b === analysed ? { ...b, analysis: next } : b)) }))}
          gameTab={<Reflections activity={activity} onSaved={setActivity} />}
          settings={
            <>
              {activity.activitySessionTypeName === 'Game' && <WarmupSetting activity={activity} onSaved={setActivity} />}
              {analysisError && <p className="error">{analysisError}</p>}
              <button type="button" className="game-text-btn" onClick={() => setAnalysisOn(analysed, false)}>Hide point-by-point analysis</button>
            </>
          }
        />
      ) : (
        <>
      {!hasFieldData && (
          <p className="notes">
            {activity.type === 'Ultimate'
              ? 'No on/off-field data for this activity yet — it needs to be classified as “Game” with a synced GPS track.'
              : `${formatClock(activity.durationSeconds)} logged.`}
          </p>
        )}
  
        {hasFieldData && (
          <>
            <FieldSplitBar
              liveSeconds={liveSeconds}
              onFieldSeconds={activity.onFieldSeconds}
              offFieldSeconds={activity.offFieldSeconds}
              mixedSeconds={activity.mixedSeconds ?? 0}
            />
  
            <FieldTimeline timeline={timeline} />
  
            <div className="game-stat-row">
              {activity.pointsPlayed != null && (
                <div className="stat-card">
                  <span className="stat-label">Points played</span>
                  <span className="stat-value">
                    {activity.pointsPlayed}
                    {totalGamePoints != null && <span className="stat-denominator"> / {totalGamePoints}</span>}
                  </span>
                </div>
              )}
              {activity.restPeriods != null && (
                <div className="stat-card">
                  <span className="stat-label">Rest periods</span>
                  <span className="stat-value">{activity.restPeriods}</span>
                </div>
              )}
              {livePerPoint != null && (
                <div className="stat-card">
                  <span className="stat-label">Live min / point</span>
                  <span className="stat-value">{livePerPoint}</span>
                </div>
              )}
              {activity.distanceKm != null && (
                <div className="stat-card">
                  <span className="stat-label">Distance covered</span>
                  <span className="stat-value">{Number(activity.distanceKm).toFixed(2)} km</span>
                </div>
              )}
              {activity.livePlayDistanceKm != null && (
                <div className="stat-card">
                  <span className="stat-label">Distance in play</span>
                  <span className="stat-value">{Number(activity.livePlayDistanceKm).toFixed(2)} km</span>
                </div>
              )}
            </div>
  
            {pointsOverFinalScore && (
              <p className="game-method-note game-warning">
                Detected {activity.pointsPlayed} points but the final score only totals {totalGamePoints} — the point counter has over-counted this game.
              </p>
            )}
  
            {activity.lapClassifierMethod && (
              <p className="game-method-note">
                Computed {METHOD_LABELS[activity.lapClassifierMethod] ?? activity.lapClassifierMethod}
                {activity.trackSampleCount > 0 && ` · ${activity.trackSampleCount} GPS samples`}
                {activity.alternationViolations > 0 && ` · ${activity.alternationViolations} alternation violation${activity.alternationViolations === 1 ? '' : 's'}`}
              </p>
            )}
          </>
        )}
  
        {activity.activitySessionTypeName === 'Game' && (
          <WarmupSetting activity={activity} onSaved={setActivity} />
        )}

          {switchedOff && (
            <button type="button" className="secondary-btn game-row-link" onClick={() => setAnalysisOn(switchedOff, true)}>
              <span>Show point-by-point analysis</span>
            </button>
          )}
          {analysisError && <p className="error">{analysisError}</p>}

          {activity.type === 'Ultimate' && <Reflections activity={activity} onSaved={setActivity} />}
        </>
      )}
    </main>
  )
}

// Free-text post-game reflections. Stored apart from Notes, which the Garmin
// sync rewrites from the activity title.
function Reflections({ activity, onSaved }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState(null)
  const saved = activity.reflection ?? ''

  function open() {
    setDraft(saved)
    setErr(null)
    setEditing(true)
  }

  async function save() {
    setErr(null)
    setSaving(true)
    try {
      onSaved(await updateActivityReflection(activity.id, draft))
      setEditing(false)
    } catch (e) {
      setErr(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="game-reflection">
      <h2 className="trend-chart-title">Reflections</h2>
      {editing ? (
        <>
          <textarea
            className="game-reflection-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="How did it go? What worked, what to work on…"
            aria-label="Reflections"
            autoFocus
          />
          <div className="game-score-row">
            <button type="button" className="activity-classify-btn" onClick={save} disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className="activity-classify-btn" onClick={() => setEditing(false)} disabled={saving}>
              Cancel
            </button>
            {err && <span className="error">{err}</span>}
          </div>
        </>
      ) : saved ? (
        <>
          <p className="game-reflection-text">{saved}</p>
          <div className="game-score-row">
            <button type="button" className="activity-classify-btn" onClick={open}>Edit</button>
          </div>
        </>
      ) : (
        <div className="game-score-row">
          <button type="button" className="activity-classify-btn" onClick={open}>Add reflections</button>
        </div>
      )}
    </section>
  )
}

// Manual final score for a game, entered as a pair. Garmin has no team score.
function ScoreLine({ activity, onSaved }) {
  const [editing, setEditing] = useState(false)
  const [ours, setOurs] = useState('')
  const [theirs, setTheirs] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState(null)

  const hasScore = activity.finalScoreFor != null && activity.finalScoreAgainst != null

  function open() {
    setOurs(activity.finalScoreFor != null ? String(activity.finalScoreFor) : '')
    setTheirs(activity.finalScoreAgainst != null ? String(activity.finalScoreAgainst) : '')
    setErr(null)
    setEditing(true)
  }

  async function save(clear) {
    setErr(null)
    let body
    if (clear) {
      body = { finalScoreFor: null, finalScoreAgainst: null }
    } else {
      const f = Number(ours)
      const a = Number(theirs)
      if (ours === '' || theirs === '' || Number.isNaN(f) || Number.isNaN(a) || f < 0 || a < 0) {
        setErr('Enter both scores.')
        return
      }
      body = { finalScoreFor: f, finalScoreAgainst: a }
    }
    setSaving(true)
    try {
      onSaved(await updateActivityScore(activity.id, body))
      setEditing(false)
    } catch (e) {
      setErr(e.message)
    } finally {
      setSaving(false)
    }
  }

  if (editing) {
    return (
      <div className="game-score-row">
        <input
          type="number" inputMode="numeric" min="0" className="game-score-input"
          value={ours} onChange={(e) => setOurs(e.target.value)} aria-label="Our score"
        />
        <span className="game-score-dash">–</span>
        <input
          type="number" inputMode="numeric" min="0" className="game-score-input"
          value={theirs} onChange={(e) => setTheirs(e.target.value)} aria-label="Opponent score"
        />
        <button type="button" className="activity-classify-btn" onClick={() => save(false)} disabled={saving}>Save</button>
        <button type="button" className="activity-classify-btn" onClick={() => setEditing(false)} disabled={saving}>Cancel</button>
        {hasScore && (
          <button type="button" className="activity-classify-btn" onClick={() => save(true)} disabled={saving}>Clear</button>
        )}
        {err && <span className="error">{err}</span>}
      </div>
    )
  }

  return (
    <div className="game-score-row">
      {hasScore ? (
        <>
          <span className="game-score-value">{activity.finalScoreFor}–{activity.finalScoreAgainst}</span>
          <button type="button" className="activity-classify-btn" onClick={open}>Edit score</button>
        </>
      ) : (
        <button type="button" className="activity-classify-btn" onClick={open}>Add final score</button>
      )}
    </div>
  )
}

// "Was a warmup recorded?" — when known, it fixes where gameplay starts
// instead of the detector guessing from line-ups. Saving reclassifies the
// game, so the stats and timeline above/below refresh from the response.
const WARMUP_OPTIONS = [
  { value: true, label: 'Yes' },
  { value: false, label: 'No' },
  { value: null, label: 'Don’t know' },
]

// Collapsed to one quiet line by default: it's a correction for the detector,
// set once per game at most, not something to read every visit.
function WarmupSetting({ activity, onSaved }) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState(null)
  const current = activity.warmupRecorded ?? null

  if (!open) {
    const label = WARMUP_OPTIONS.find((o) => o.value === current).label
    return (
      <p className="game-method-note warmup-summary">
        Warmup recorded: {label}
        <button type="button" className="activity-classify-btn" onClick={() => setOpen(true)}>Change</button>
      </p>
    )
  }

  async function choose(value) {
    if (value === current || saving) return
    setErr(null)
    setSaving(true)
    try {
      onSaved(await updateWarmupRecorded(activity.id, value))
    } catch (e) {
      setErr(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mode-setting warmup-setting">
      <span className="mode-setting-label" id="warmup-label">Warmup recorded?</span>
      <div className="mode-toggle mode-toggle-3" role="group" aria-labelledby="warmup-label">
        {WARMUP_OPTIONS.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            className={`mode-toggle-btn mode-toggle-btn-compact${o.value === current ? ' mode-toggle-btn-on' : ''}`}
            aria-pressed={o.value === current}
            disabled={saving}
            onClick={() => choose(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
      <p className="game-method-note warmup-hint">
        {current === false && 'Gameplay counted from the start of the recording.'}
        {current === true && 'Gameplay starts after the warmup lap, or is detected from line-ups if you didn’t press one.'}
        {current === null && 'Gameplay start is detected from line-ups.'}
        <button type="button" className="activity-classify-btn" onClick={() => setOpen(false)}>Done</button>
      </p>
      {err && <p className="error">{err}</p>}
    </div>
  )
}
