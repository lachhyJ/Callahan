import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { getClubSession, getClubSessions, getClubSessionStream, setGameplayAnalysis } from '../api/client'
import { formatDateLong, formatTimeOfDay } from '../dateUtils'
import { formatHoursMinutes } from '../utils/format'
import { zoneShares, versusUsual, formatVersus, movingPct, intensityMinutes } from '../utils/clubSessions'
import GarminNameEditor from '../components/GarminNameEditor'
import ClubSessionStreamChart from '../components/ClubSessionStreamChart'
import ClubSessionBlocks from '../components/ClubSessionBlocks'

function Stat({ label, value, unit, detail, versus }) {
  if (value == null) return null
  return (
    <div className="stat-card">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}{unit ? ` ${unit}` : ''}</span>
      {detail && <span className="stat-label">{detail}</span>}
      {versus && <span className="stat-label">{formatVersus(versus)}</span>}
    </div>
  )
}

// Garmin's aerobic / anaerobic training effect, each on its own 0-5 scale.
function TrainingEffect({ session }) {
  if (session.aerobicTrainingEffect == null) return null
  const rows = [['Aerobic', session.aerobicTrainingEffect], ['Anaerobic', session.anaerobicTrainingEffect]]
  return (
    <section>
      <h2 className="trend-chart-title">Training effect</h2>
      {rows.filter(([, v]) => v != null).map(([label, v]) => (
        <div key={label} className="club-effect-row">
          <span>{label}</span>
          <div className="club-effect-track" aria-hidden="true">
            <div className="club-effect-fill" style={{ width: `${Math.min(100, (Number(v) / 5) * 100)}%` }} />
          </div>
          <span className="club-effect-value">{Number(v).toFixed(1)}</span>
        </div>
      ))}
    </section>
  )
}

export default function ClubSessionPage() {
  const { sessionId } = useParams()
  const [session, setSession] = useState(null)
  const [all, setAll] = useState([])
  const [stream, setStream] = useState(null)
  const [error, setError] = useState(null)
  const [analysisBusy, setAnalysisBusy] = useState(false)
  const navigate = useNavigate()
  const [analysisError, setAnalysisError] = useState(null)

  useEffect(() => {
    setSession(null)
    setError(null)
    getClubSession(sessionId).then(setSession).catch((err) => setError(
      // 404 covers a deleted activity, one no longer tagged Club Training, and one from before the club-session count start.
      err.status === 404 ? 'This isn\'t in the club sessions list. It may have been retagged or deleted, or be from before 18 Nov, when club sessions start counting.' : err.message,
    ))
  }, [sessionId])

  // Silent like the comparison: the chart is an extra, and a failed or empty
  // (204) read just leaves it off the page.
  useEffect(() => {
    setStream(null)
    getClubSessionStream(sessionId).then(setStream).catch(() => {})
  }, [sessionId])

  // Silent: the comparison is an extra, never allowed to block the figures.
  useEffect(() => {
    getClubSessions().then(setAll).catch(() => {})
  }, [])

  async function handleAnalyse(blockStartSeconds) {
    setAnalysisBusy(true)
    setAnalysisError(null)
    try {
      await setGameplayAnalysis(sessionId, blockStartSeconds, true)
      navigate(`/club-sessions/${sessionId}/gameplay/${blockStartSeconds}`)
    } catch (err) {
      setAnalysisError(err.message)
    } finally {
      setAnalysisBusy(false)
    }
  }

  if (error) {
    return (
      <main className="page">
        <p className="error">{error}</p>
        <p><Link to="/club-sessions" className="season-link club-back-link">All club sessions</Link></p>
      </main>
    )
  }
  if (!session) return <main className="page"><p>Loading…</p></main>

  const vs = (pick) => versusUsual(all, session, pick)
  const shares = zoneShares(session.zoneSeconds, session.durationSeconds)

  return (
    <main className="page">
      <p className="session-date">{[
        formatDateLong(session.date),
        session.startTimeLocal && formatTimeOfDay(session.startTimeLocal),
        formatHoursMinutes(session.durationSeconds),
      ].filter(Boolean).join(' · ')}</p>
      <h1 className="game-title">{session.title?.trim() || 'Club Training'}</h1>
      <GarminNameEditor key={session.id} activityId={session.id} name={session.title} pending={session.garminNamePending} />

      {/* The track-derived figures lead: they are the ones Garmin doesn't give you. */}
      <div className="stat-grid">
        <Stat label="Distance" value={session.distanceKm == null ? null : Number(session.distanceKm).toFixed(1)} unit="km" versus={vs((s) => s.distanceKm)} />
        <Stat label="High-speed distance" value={session.highSpeedDistanceM == null ? null : Math.round(session.highSpeedDistanceM)} unit="m" versus={vs((s) => s.highSpeedDistanceM)} />
        <Stat label="High-speed efforts" value={session.sprintCount} versus={vs((s) => s.sprintCount)} />
        <Stat label="Training load" value={session.trainingLoad == null ? null : Math.round(session.trainingLoad)} versus={vs((s) => s.trainingLoad)} />
        <Stat
          label="Moving time"
          value={session.movingSeconds == null ? null : formatHoursMinutes(session.movingSeconds)}
          detail={movingPct(session) == null ? null : `${Math.round(movingPct(session))}% of ${formatHoursMinutes(session.durationSeconds)}`}
          versus={vs(movingPct)}
        />
        <Stat
          label="Intensity minutes"
          value={intensityMinutes(session)}
          detail={`${session.moderateIntensityMinutes} mod + ${session.vigorousIntensityMinutes} vig ×2`}
          versus={vs(intensityMinutes)}
        />
        <Stat label="Est. sweat loss" value={session.sweatLossMl == null ? null : (session.sweatLossMl / 1000).toFixed(1)} unit="L" versus={vs((s) => s.sweatLossMl)} />
        <Stat label="Body Battery" value={session.bodyBatteryChange == null ? null : String(session.bodyBatteryChange).replace('-', '\u2212')} />
        <Stat label="Avg HR" value={session.avgHeartRate} unit="bpm" />
        <Stat label="Max HR" value={session.maxHeartRate} unit="bpm" />
      </div>
      <TrainingEffect session={session} />

      {stream?.t?.length > 1 && (
        <section>
          <h2 className="trend-chart-title">{stream.hr ? 'Speed and heart rate' : 'Speed'}</h2>
          <ClubSessionStreamChart stream={stream} />
        </section>
      )}

      {stream?.blocks?.length > 0 && (
        <ClubSessionBlocks blocks={stream.blocks} sessionId={sessionId} onAnalyse={handleAnalyse} busy={analysisBusy} />
      )}
      {analysisError && <p className="error">{analysisError}</p>}

      {shares && (
        <section>
          <h2 className="trend-chart-title">Time in heart-rate zones</h2>
          <div className="club-zone-bar" role="img" aria-label="Share of time in each heart-rate zone">
            {shares.map((z) => (
              <div key={z.zone} className={`club-zone club-zone-${z.zone}`} style={{ width: `${z.pct}%` }} />
            ))}
          </div>
          <ul className="club-zone-legend">
            {shares.map((z) => (
              <li key={z.zone}><i className={`club-zone-swatch club-zone-${z.zone}`} />{z.label} · {formatHoursMinutes(z.sec)} · {Math.round(z.pct)}%</li>
            ))}
          </ul>
        </section>
      )}

      {/* Each sentence only when its figure is on the page: a session with no
          synced track shows no high-speed tiles, and may have no distance either. */}
      <p className="game-method-note">
        {session.distanceKm != null && 'Distance is the whole recording, warm-up and rests included, since a club session is one continuous activity. '}
        {session.sprintCount == null
          ? 'No GPS track has synced for this session yet, so there are no high-speed figures.'
          : 'High-speed distance and efforts count running above 5.5 m/s in the GPS track: hard running, not only flat-out sprints. The threshold is provisional.'}
      </p>
      <p><Link to="/club-sessions" className="season-link club-back-link">All club sessions</Link></p>
    </main>
  )
}
