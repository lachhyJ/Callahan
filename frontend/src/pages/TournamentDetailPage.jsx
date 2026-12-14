import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { getActivities, getClubSessionStream, getTournaments } from '../api/client'
import { formatDateRange, formatDateMedium } from '../dateUtils'
import { formatHoursMinutes } from '../utils/format'
import { pressFigures, sumFigures } from '../utils/gameFigures'
import { summariseGames, groupByDay, unclassifiedTournamentActivities, compareByPlayOrder } from '../utils/tournamentStats'
import GameSummaryStats from '../components/GameSummaryStats'
import TournamentGameChart from '../components/TournamentGameChart'
import TournamentGameRow from '../components/TournamentGameRow'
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
  // Press-based figures per game id; null for a game with no analysed presses.
  const [figures, setFigures] = useState(null)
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
        const mine = allGames
          .filter((g) => g.tournamentId === id)
          // Oldest first: the game-by-game chart reads left to right. The
          // day and game lists below render reversed, newest on top.
          .sort(compareByPlayOrder)
        setGames(mine)
        // Each game's watch analysis, fetched alongside; a game that has none
        // (or whose fetch fails) just keeps its GPS-detector figures.
        Promise.all(mine.map((g) =>
          getClubSessionStream(g.id).then((s) => [g.id, pressFigures(g, s)]).catch(() => [g.id, null]),
        )).then((pairs) => setFigures(Object.fromEntries(pairs)))
      })
      .catch((err) => setError(err.message))
  }, [id])

  useEffect(() => {
    setGames(null)
    setUnclassified([])
    setTournament(null)
    setFigures(null)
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
  const totals = figures ? sumFigures(games, figures) : null
  const usePresses = totals != null && totals.pressGames > 0
  const dayTotals = (d) => (usePresses ? sumFigures(d.games, figures) : null)

  // Distance per game, not live play: live minutes ranked games by how well
  // the point detector did, not by how they went (AMUC DII review).
  const chartPoints = games
    .filter((g) => g.distanceKm)
    .map((g) => ({ date: g.date, value: Number(g.distanceKm) }))

  return (
    <main className="page">
      <p className="session-date">{formatDateRange(tournament.startDate, tournament.endDate)}</p>
      <h1 className="game-title">{tournament.name}</h1>

      {usePresses ? (
        <>
          <div className="stat-grid">
            <div className="stat-card">
              <span className="stat-label">Games</span>
              <span className="stat-value">{totals.gameCount}</span>
            </div>
            <div className="stat-card">
              <span className="stat-label">Points played</span>
              <span className="stat-value">{totals.points}</span>
              <span className="stat-qualifier stat-qualifier-quiet">
                {totals.pressGames === totals.gameCount
                  ? 'your lap presses'
                  : `presses for ${totals.pressGames} of ${totals.gameCount} games, GPS for the rest`}
                {summary.gamesWithMetrics > 0 && totals.pressGames === totals.gameCount ? ` · GPS detector said ~${summary.totalPoints}` : ''}
              </span>
            </div>
            <div className="stat-card">
              <span className="stat-label">Time on points</span>
              <span className="stat-value">{formatHoursMinutes(totals.liveSec)}</span>
              <span className="stat-qualifier stat-qualifier-quiet">
                press-timed{totals.pressGames < totals.gameCount ? `, ${totals.pressGames} of ${totals.gameCount} games` : ''}
              </span>
            </div>
            {summary.totalDistanceKm > 0 && (
              <div className="stat-card">
                <span className="stat-label">Distance covered</span>
                <span className="stat-value">{summary.totalDistanceKm.toFixed(1)} km</span>
                <span className="stat-qualifier stat-qualifier-quiet">Garmin's figure, whole games</span>
              </div>
            )}
            {totals.distanceM > 0 && (
              <div className="stat-card stat-card-wide">
                <span className="stat-label">Distance on points</span>
                <span className="stat-value">{(totals.distanceM / 1000).toFixed(1)} km</span>
              </div>
            )}
          </div>
          {totals.openFlags > 0 && (
            <p className="tg-check">
              <span aria-hidden="true">⚑</span> {totals.openFlags} lap{totals.openFlags === 1 ? '' : 's'} to check across {totals.flaggedGames} of {totals.gameCount} games. Counts may shift if a press was missed.
            </p>
          )}
        </>
      ) : (
        <GameSummaryStats summary={summary} noun="tournament" />
      )}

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
                  {dayTotals(d) ? (
                    <>
                      <span>{dayTotals(d).points} pts</span>
                      {dayTotals(d).liveSec > 0 && <span>{formatHoursMinutes(dayTotals(d).liveSec)}</span>}
                      {d.summary.totalDistanceKm > 0 && <span>{d.summary.totalDistanceKm.toFixed(1)} km</span>}
                      {dayTotals(d).openFlags > 0 && <span className="tg-flag">⚑ {dayTotals(d).openFlags}</span>}
                    </>
                  ) : d.summary.gamesWithMetrics > 0 ? (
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
              <TournamentGameRow key={g.id} game={g} figures={figures?.[g.id] ?? null} />
            ))}
          </div>
        </div>
      </section>
      )}
      {toast && <UndoToast message={toast.message} onUndo={toast.undo} onDismiss={dismiss} />}
    </main>
  )
}
