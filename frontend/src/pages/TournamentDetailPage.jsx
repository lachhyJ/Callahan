import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { getActivities, getTournaments } from '../api/client'
import { formatDateRange, formatDateMedium } from '../dateUtils'
import { summariseGames, groupByDay, unclassifiedTournamentActivities, compareByPlayOrder } from '../utils/tournamentStats'
import GameSummaryStats from '../components/GameSummaryStats'
import TournamentGameChart from '../components/TournamentGameChart'
import GameRow from '../components/GameRow'
import PendingGameRow from '../components/PendingGameRow'
import UndoToast from '../components/UndoToast'
import useMarkAsGame from '../hooks/useMarkAsGame'

// Roll-up for one tournament weekend. Ordering is deliberate: weekend totals
// first, per-day load second, game-by-game last — the individual-performance
// cut sits below the weekend view rather than being the first thing seen.
export default function TournamentDetailPage() {
  const { tournamentId } = useParams()
  const id = Number(tournamentId)
  const [games, setGames] = useState(null)
  const [unclassified, setUnclassified] = useState([])
  const [tournament, setTournament] = useState(null)
  const [error, setError] = useState(null)

  const load = useCallback(() => {
    Promise.all([
      getActivities({ type: 'Ultimate', sessionType: 'Game' }),
      getTournaments(),
      getActivities({ type: 'Ultimate' }),
    ])
      .then(([allGames, tournaments, allUltimate]) => {
        const t = tournaments.find((x) => x.id === id)
        if (!t) {
          setError('Tournament not found.')
          return
        }
        setTournament(t)
        setUnclassified(unclassifiedTournamentActivities(allUltimate, allGames).filter((a) => a.tournamentId === id))
        setGames(
          allGames
            .filter((g) => g.tournamentId === id)
            // Oldest first: the game-by-game chart reads left to right. The
            // day and game lists below render reversed, newest on top.
            .sort(compareByPlayOrder),
        )
      })
      .catch((err) => setError(err.message))
  }, [id])

  useEffect(() => {
    setGames(null)
    setUnclassified([])
    setTournament(null)
    setError(null)
    load()
  }, [load])

  const { markAsGame, busy, error: markError, toast, dismiss } = useMarkAsGame(load)

  if (error) {
    return (
      <main className="page">
        <p className="error">{error}</p>
      </main>
    )
  }

  if (!games || !tournament) {
    return (
      <main className="page">
        <p>Loading tournament…</p>
      </main>
    )
  }

  const summary = summariseGames(games)
  const days = groupByDay(games)

  // Distance per game, not live play: live minutes ranked games by how well
  // the point detector did, not by how they went (AMUC DII review).
  const chartPoints = games
    .filter((g) => g.distanceKm)
    .map((g) => ({ date: g.date, value: Number(g.distanceKm) }))

  return (
    <main className="page">
      <p className="session-date">{formatDateRange(tournament.startDate, tournament.endDate)}</p>
      <h1 className="game-title">{tournament.name}</h1>

      <GameSummaryStats summary={summary} noun="tournament" />

      {days.length > 1 && (
        <section className="section-gap">
          <h2 className="trend-chart-title">By day</h2>
          <div className="history-week-list">
            {[...days].reverse().map((d) => (
              <div key={d.date} className="history-week">
                <div className="history-week-header">
                  <span>{formatDateMedium(d.date)}</span>
                  <span className="history-week-count">
                    {d.summary.gameCount} game{d.summary.gameCount === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="tournament-day-stats">
                  {d.summary.gamesWithMetrics > 0 ? (
                    <>
                      <span>~{d.summary.totalPoints} pts</span>
                      {d.summary.totalDistanceKm > 0 && (
                        <span>{d.summary.totalDistanceKm.toFixed(1)} km</span>
                      )}
                    </>
                  ) : (
                    <span>No field data</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {unclassified.length > 0 && (
        <section className="section-gap">
          <h2 className="trend-chart-title">Needs classifying</h2>
          <p className="game-method-note">
            {unclassified.length === 1 ? 'This activity is' : 'These activities are'} attached to
            the tournament but not tagged "Game", so {unclassified.length === 1 ? "it's" : "they're"} left
            out of the numbers above.
          </p>
          {markError && <p className="error">{markError}</p>}
          <div className="history-week-list">
            <div className="history-week">
              {unclassified.map((a) => (
                <PendingGameRow key={a.id} activity={a} onMarkGame={markAsGame} disabled={busy} />
              ))}
            </div>
          </div>
        </section>
      )}

      {(games.length > 0 || unclassified.length === 0) && (
      <section className="section-gap">
        <h2 className="trend-chart-title">Game by game</h2>
        {chartPoints.length >= 2 && (
          <TournamentGameChart points={chartPoints} unitLabel="km" caption="km covered per game — in the order played" />
        )}
        <div className="history-week-list section-gap">
          <div className="history-week">
            {[...games].reverse().map((g) => (
              <GameRow key={g.id} game={g} />
            ))}
          </div>
        </div>
      </section>
      )}
      {toast && <UndoToast message={toast.message} onUndo={toast.undo} onDismiss={dismiss} />}
    </main>
  )
}
