import { summary } from './gameplayPoints'
import { findChecks } from './gameplayChecks'

// A game's numbers from the watch's lap presses, for the tournament page. The
// same block, flags and counts the game page shows, so the two never disagree.
// Null when the game has no analysed block (no watch data, or switched off):
// callers fall back to the GPS detector's figures for it.

// The gameplay block shown point by point: the one with the most points.
export function analysedBlock(stream) {
  const blocks = stream?.blocks?.filter((b) => b.kind === 'gameplay' && b.analysis) ?? []
  return blocks.sort((a, b) => b.analysis.points.length - a.analysis.points.length)[0] ?? null
}

export function pressFigures(activity, stream) {
  const block = analysedBlock(stream)
  if (!block) return null
  const { analysis } = block
  const s = summary(analysis.points)
  const scoreTotal = activity.finalScoreFor != null && activity.finalScoreAgainst != null
    ? activity.finalScoreFor + activity.finalScoreAgainst
    : null
  const checked = analysis.checkedFlags ?? []
  const open = findChecks({ analysis, gpsPoints: activity.pointsPlayed ?? null, scoreTotal })
    .filter((c) => !checked.includes(c.key))
  return { points: s.count, liveSec: s.liveSec, distanceM: s.distanceM, openFlags: open.length }
}

// Totals over games. `figures` maps activity id to pressFigures() or null. A
// game without presses counts its detector points (when it has any) toward the
// total, but adds no time or distance: those come from presses only.
export function sumFigures(games, figures) {
  let points = 0, pressGames = 0, liveSec = 0, distanceM = 0, openFlags = 0, flaggedGames = 0
  for (const g of games) {
    const f = figures[g.id]
    if (f) {
      pressGames += 1
      points += f.points
      liveSec += f.liveSec
      distanceM += f.distanceM
      openFlags += f.openFlags
      if (f.openFlags > 0) flaggedGames += 1
    } else {
      points += g.pointsPlayed ?? 0
    }
  }
  return { gameCount: games.length, pressGames, points, liveSec, distanceM, openFlags, flaggedGames }
}

// What a game is called inside its own tournament's page: just the opponent,
// since the page header already names the tournament. Falls back to the
// Garmin name for games with no opponent set.
export function gameTitleInTournament(game) {
  return game.opponent?.trim() || game.notes?.trim() || 'Game'
}

// The game page's heading: the opponent once it has one and a tournament, else
// the name as typed. The full Garmin name still shows on its own line.
export function gameHeading(activity) {
  const opponent = activity.opponent?.trim()
  return opponent && activity.tournamentId ? opponent : null
}
