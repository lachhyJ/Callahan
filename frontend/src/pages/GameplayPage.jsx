import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { getClubSession, getClubSessionStream, setGameplayAnalysis } from '../api/client'
import { formatDateLong, formatTimeOfDay } from '../dateUtils'
import { formatElapsed } from '../utils/sessionHeartRate'
import GameplayBody from '../components/GameplayBody'

// One gameplay block of a club session. The analysis itself is GameplayBody,
// shared with the game page.
export default function GameplayPage() {
  const { sessionId, blockStart } = useParams()
  const navigate = useNavigate()
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let stale = false
    setData(null)
    setError(null)
    Promise.all([getClubSession(sessionId), getClubSessionStream(sessionId)])
      .then(([session, stream]) => {
        if (stale) return
        const block = stream?.blocks?.find((b) => String(b.blockStartSeconds) === blockStart)
        setData({ session, analysis: block?.analysis ?? null, track: stream?.t ? { t: stream.t, spd: stream.spd } : null })
      })
      .catch((err) => { if (!stale) setError(err.message) })
    return () => { stale = true }
  }, [sessionId, blockStart])

  if (!data) return <main className="page">{error ? <p className="error">{error}</p> : <p>Loading…</p>}</main>

  const { session, analysis, track } = data
  const title = (
    <>
      <p className="session-date">{formatDateLong(session.date)} · {session.title?.trim() || 'Club Training'}</p>
      <h1 className="game-title">Gameplay</h1>
    </>
  )
  if (!analysis) return <main className="page">{title}<p>This block isn't being analysed. Open it from the session page.</p></main>

  // The clock time if known, else time into the session.
  const when = (sec) => session.startTimeLocal
    ? formatTimeOfDay(new Date(new Date(session.startTimeLocal).getTime() + sec * 1000))
    : formatElapsed(sec)

  async function hideAnalysis() {
    setBusy(true)
    setError(null)
    try {
      await setGameplayAnalysis(sessionId, Number(blockStart), false)
      if (window.history.state?.idx > 0) navigate(-1)
      else navigate(`/club-sessions/${sessionId}`, { replace: true })
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <main className="page">
      {title}
      <GameplayBody
        analysis={analysis}
        activityId={sessionId}
        blockStart={Number(blockStart)}
        when={when}
        onChange={(next) => setData({ session, analysis: next, track })}
        track={track}
        onReload={() => getClubSessionStream(sessionId).then((stream) => {
          const block = stream?.blocks?.find((b) => String(b.blockStartSeconds) === blockStart)
          if (block?.analysis) setData({ session, analysis: block.analysis, track })
        })}
        settings={
          <>
            {error && <p className="error">{error}</p>}
            <button type="button" className="game-text-btn" disabled={busy} onClick={hideAnalysis}>Hide gameplay analysis</button>
          </>
        }
      />
    </main>
  )
}
