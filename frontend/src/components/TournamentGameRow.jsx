import { Link } from 'react-router-dom'
import { formatDateMedium, formatTimeOfDay } from '../dateUtils'
import { formatClock } from '../utils/format'
import { gameTitleInTournament } from '../utils/gameFigures'

// One game inside its tournament's page. The opponent is the title (the page
// header already says which tournament), with the press-based figures below.
// A game with no presses shows the GPS detector's count, marked as such.
export default function TournamentGameRow({ game, figures }) {
  const when = [formatDateMedium(game.date), game.startTimeLocal && formatTimeOfDay(game.startTimeLocal)].filter(Boolean).join(' · ')
  const km = game.distanceKm ? `${Number(game.distanceKm).toFixed(1)} km` : null
  return (
    <Link to={`/activities/${game.id}`} className="history-item games-list-row tg-row">
      <span className="tg-row-top">
        <span className="tg-row-title">{gameTitleInTournament(game)}</span>
        <span className="tg-row-when">{when}</span>
      </span>
      <span className="tg-row-figures">
        {figures ? (
          <>
            <b>{figures.points} pts</b>
            <b>{formatClock(figures.liveSec)} on points</b>
          </>
        ) : game.pointsPlayed != null ? (
          <>
            <b>~{game.pointsPlayed} pts</b>
            <span>GPS only</span>
          </>
        ) : null}
        {km && <b>{km}</b>}
        {figures?.openFlags > 0 && (
          <span className="tg-flag" aria-label={`${figures.openFlags} laps to check`}>⚑ {figures.openFlags}</span>
        )}
      </span>
    </Link>
  )
}
