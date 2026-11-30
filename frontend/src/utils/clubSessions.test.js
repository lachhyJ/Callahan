import { describe, it, expect } from 'vitest'
import { zoneShares, versusUsual, formatVersus, CLUB_COLUMNS, isListedClubSession } from './clubSessions'

describe('zoneShares', () => {
  it('is null without zones or with an all-zero set', () => {
    expect(zoneShares(null)).toBeNull()
    expect(zoneShares([0, 0, 0, 0, 0])).toBeNull()
  })
  it('shares sum to 100 with no time below zone 1', () => {
    const shares = zoneShares([50, 25, 25, 0, 0], 100)
    expect(shares.map((s) => s.pct)).toEqual([50, 25, 25, 0, 0])
  })
  it('adds the time below zone 1 as a leading segment of the whole session', () => {
    const shares = zoneShares([30, 20, 0, 0, 0], 100)
    expect(shares.map((s) => [s.zone, s.pct])).toEqual([[0, 50], [1, 30], [2, 20], [3, 0], [4, 0], [5, 0]])
  })
  it('falls back to the zone total without a usable duration', () => {
    expect(zoneShares([50, 50, 0, 0, 0], null)[0].pct).toBe(50)
    expect(zoneShares([50, 50, 0, 0, 0], 80)[0].pct).toBe(50)
  })
})

describe('versusUsual', () => {
  const sessions = [
    { id: 1, sprintCount: 10 }, { id: 2, sprintCount: 20 }, { id: 3, sprintCount: 10 }, { id: 4, sprintCount: 20 },
    { id: 5, sprintCount: 30 }, { id: 6, sprintCount: null },
  ]
  const pick = (s) => s.sprintCount
  it('compares against the mean of the other sessions that have the figure', () => {
    expect(versusUsual(sessions, sessions[4], pick)).toEqual({ pct: 100, n: 4 })
  })
  it('is null with fewer than four others, or when the session lacks the figure', () => {
    expect(versusUsual(sessions.slice(0, 4), sessions[0], pick)).toBeNull()
    expect(versusUsual(sessions, sessions[5], pick)).toBeNull()
  })
})

describe('formatVersus', () => {
  it('uses a real minus sign, names the sample, and words a zero', () => {
    expect(formatVersus({ pct: -38, n: 5 })).toBe('\u221238% vs avg of 5 sessions')
    expect(formatVersus({ pct: 8, n: 5 })).toBe('+8% vs avg of 5 sessions')
    expect(formatVersus({ pct: 0, n: 5 })).toBe('Same as avg of 5 sessions')
  })
})

describe('CLUB_COLUMNS', () => {
  it('renders missing figures as null so the row can show a dash', () => {
    const s = { distanceKm: null, avgHeartRate: null, trainingLoad: null, sprintCount: null }
    expect(CLUB_COLUMNS.map((c) => c.value(s))).toEqual([null, null, null, null])
  })
})

describe('isListedClubSession', () => {
  const club = { type: 'Ultimate', date: '2026-11-18', activitySessionTypeName: 'Club Training', sessionTypes: [] }

  it('lists a club session on or after the count start', () => {
    expect(isListedClubSession(club)).toBe(true)
  })

  it('leaves out a club session from before the count start', () => {
    expect(isListedClubSession({ ...club, date: '2026-11-17' })).toBe(false)
  })

  it('counts Club Training as an extra tag', () => {
    expect(isListedClubSession({ ...club, activitySessionTypeName: 'Pod', sessionTypes: [{ name: 'Club Training' }] })).toBe(true)
  })

  it('leaves out other Ultimate sessions and non-Ultimate activities', () => {
    expect(isListedClubSession({ ...club, activitySessionTypeName: 'Pod' })).toBe(false)
    expect(isListedClubSession({ ...club, type: 'Run' })).toBe(false)
  })
})
