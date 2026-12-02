import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getClubSession, getClubSessions, getClubSessionStream } from '../api/client'
import { formatDateLong, formatTimeOfDay } from '../dateUtils'
import { formatHoursMinutes } from '../utils/format'
import { zoneShares, versusUsual, formatVersus } from '../utils/clubSessions'
import GarminNameEditor from '../components/GarminNameEditor'
import ClubSessionStreamChart from '../components/ClubSessionStreamChart'

function Stat({ label, value, unit, versus }) {
  if (value == null) return null
  return (
    <div className="stat-card">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}{unit ? ` ${unit}` : ''}</span>
      {versus && <span className="stat-label">{formatVersus(versus)}</span>}
    </div>
  )
}

// Garmin's aerobic / anaerobic training effect, one decimal each so "2" and
// "2.2" don't sit side by side looking like different kinds of number.
function trainingEffect(s) {
  if (s.aerobicTrainingEffect == null) return null
  const fmt = (v) => (v == null ? '–' : Number(v).toFixed(1))
  return `${fmt(s.aerobicTrainingEffect)} aerobic · ${fmt(s.anaerobicTrainingEffect)} anaerobic`
}

export default function ClubSessionPage() {
  const { sessionId } = useParams()
  const [session, setSession] = useState(null)
  const [all, setAll] = useState([])
  const [stream, setStream] = useState(null)
  const [error, setError] = useState(null)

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
        <Stat label="Avg HR" value={session.avgHeartRate} unit="bpm" />
        <Stat label="Max HR" value={session.maxHeartRate} unit="bpm" />
      </div>
      {trainingEffect(session) && (
        <p className="club-training-effect">Training effect {trainingEffect(session)}</p>
      )}

      {stream?.t?.length > 1 && (
        <section>
          <h2 className="trend-chart-title">{stream.hr ? 'Speed and heart rate' : 'Speed'}</h2>
          <ClubSessionStreamChart stream={stream} />
        </section>
      )}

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
