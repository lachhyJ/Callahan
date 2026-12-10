import { formatHoursMinutes } from '../utils/format'

// Stat cards for a summariseGames() result, shared by the
// tournament and season pages. No live / not-live
// split bar here: on tournament data the fitted field box missed most of the
// play, so "not live" mostly meant "outside the box" (AMUC DII review). extraCards go after Games (e.g. a season's
// tournament count). noun names the span in the no-data note.
export default function GameSummaryStats({ summary, noun, extraCards = null }) {
  const hasMetrics = summary.gamesWithMetrics > 0
  return (
    <>
      <div className="stat-grid">
        <div className="stat-card">
          <span className="stat-label">Games</span>
          <span className="stat-value">{summary.gameCount}</span>
        </div>
        {extraCards}
        {hasMetrics && (
          <>
            <div className="stat-card">
              <span className="stat-label">Points played</span>
              <span className="stat-value">~{summary.totalPoints}</span>
              <span className="stat-qualifier">detector, ±1 per game</span>
            </div>
            {summary.totalDistanceKm > 0 && (
              <div className="stat-card">
                <span className="stat-label">Distance covered</span>
                <span className="stat-value">{summary.totalDistanceKm.toFixed(1)} km</span>
              </div>
            )}
            <div className="stat-card">
              <span className="stat-label">Detected live play</span>
              <span className="stat-value">{formatHoursMinutes(summary.totalLiveSeconds)}</span>
              <span className="stat-qualifier">at least — misses some points</span>
            </div>
            {summary.totalLiveDistanceKm > 0 && (
              <div className="stat-card">
                <span className="stat-label">Distance in detected play</span>
                <span className="stat-value">{summary.totalLiveDistanceKm.toFixed(1)} km</span>
                <span className="stat-qualifier">at least</span>
              </div>
            )}
          </>
        )}
      </div>

      {hasMetrics && (
        <p className="game-method-note">
          Points and live play come from the GPS point detector, which can split a
          point at a stoppage or miss a short one, so a game's count can be off by
          one. Distance covered is Garmin's own figure.
        </p>
      )}

      {hasMetrics && summary.gamesWithMetrics < summary.gameCount && (
        <p className="game-method-note">
          Field data covers {summary.gamesWithMetrics} of {summary.gameCount} games — the
          rest have no synced GPS track.
        </p>
      )}

      {!hasMetrics && summary.gameCount > 0 && (
        <p className="notes">
          No on/off-field data for this {noun} yet — its games need a synced GPS track.
        </p>
      )}
    </>
  )
}
