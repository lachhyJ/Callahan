import { describe, expect, it } from 'vitest'
import { analysedBlock, gameHeading, gameTitleInTournament, pressFigures, sumFigures } from './gameFigures'

const analysis = (durations, extra = {}) => ({
  points: durations.map((d, i) => ({ startSec: i * 400, durationSec: d, restSec: 100, distanceM: d * 2, highSpeedM: 0 })),
  laps: [],
  flags: [],
  ...extra,
})
const stream = (a) => ({ blocks: [{ kind: 'gameplay', analysis: a }] })

describe('pressFigures', () => {
  it('sums points, time and distance from the analysed block', () => {
    const f = pressFigures({ pointsPlayed: 3 }, stream(analysis([100, 120, 80])))
    expect(f).toMatchObject({ points: 3, liveSec: 300, distanceM: 600, openFlags: 0 })
  })

  it('counts open flags but not ones already checked', () => {
    const a = analysis([100, 100], { flags: [{ atSec: 50, mps: 6 }, { atSec: 90, mps: 7 }], checkedFlags: ['rest:50'] })
    expect(pressFigures({}, stream(a)).openFlags).toBe(1)
  })

  it('is null with no analysed block', () => {
    expect(pressFigures({}, null)).toBeNull()
    expect(pressFigures({}, { blocks: [{ kind: 'gameplay', analysis: null }] })).toBeNull()
  })

  it('picks the block with the most points', () => {
    const s = { blocks: [{ kind: 'gameplay', analysis: analysis([60]) }, { kind: 'gameplay', analysis: analysis([60, 60]) }] }
    expect(analysedBlock(s).analysis.points).toHaveLength(2)
  })
})

describe('sumFigures', () => {
  it('uses detector points for a game with no presses and adds no time for it', () => {
    const games = [{ id: 1, pointsPlayed: 6 }, { id: 2, pointsPlayed: 9 }]
    const figures = { 1: { points: 10, liveSec: 900, distanceM: 1000, openFlags: 2 }, 2: null }
    expect(sumFigures(games, figures)).toEqual({
      gameCount: 2, pressGames: 1, points: 19, liveSec: 900, distanceM: 1000, openFlags: 2, flaggedGames: 1,
    })
  })
})

describe('names', () => {
  it('shows the opponent inside a tournament, else the Garmin name', () => {
    expect(gameTitleInTournament({ opponent: ' Mudlarks ', notes: 'MT26 vs Mudlarks' })).toBe('Mudlarks')
    expect(gameTitleInTournament({ notes: 'MT26 vs Jugger' })).toBe('MT26 vs Jugger')
    expect(gameTitleInTournament({})).toBe('Game')
  })

  it('heads the game page with the opponent only when it has a tournament', () => {
    expect(gameHeading({ opponent: 'Jugger', tournamentId: 5 })).toBe('Jugger')
    expect(gameHeading({ opponent: 'Jugger', tournamentId: null })).toBeNull()
    expect(gameHeading({ tournamentId: 5 })).toBeNull()
  })
})
