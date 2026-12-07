import { describe, it, expect } from 'vitest'
import { zoneShares, versusUsual, formatVersus, CLUB_COLUMNS, isListedClubSession, movingPct, intensityMinutes } from './clubSessions'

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

describe('Garmin summary figures', () => {
  it('gives the moving share of the recording', () => {
    expect(movingPct({ movingSeconds: 30, durationSeconds: 120 })).toBe(25)
    expect(movingPct({ movingSeconds: null, durationSeconds: 120 })).toBeNull()
  })
  it('counts vigorous minutes twice, and needs both figures', () => {
    expect(intensityMinutes({ moderateIntensityMinutes: 52, vigorousIntensityMinutes: 55 })).toBe(162)
    expect(intensityMinutes({ moderateIntensityMinutes: 52, vigorousIntensityMinutes: null })).toBeNull()
  })
})

describe('versusUsual', () => {
  // 2026-11-22, 11-29, 12-06 and 12-13 are Sundays; 11-25, 12-02 and 12-09 Wednesdays.
  const sun = ['2026-11-22', '2026-11-29', '2026-12-06', '2026-12-13', '2026-12-20', '2026-12-27']
  const sessions = [
    ...[10, 20, 10, 20, 30].map((v, i) => ({ id: i + 1, date: sun[i], sprintCount: v })),
    { id: 6, date: sun[5], sprintCount: null },
    { id: 7, date: '2026-11-25', sprintCount: 500 }, { id: 8, date: '2026-12-02', sprintCount: 500 },
  ]
  const pick = (s) => s.sprintCount
  it('compares against the mean of the other same-weekday sessions that have the figure', () => {
    expect(versusUsual(sessions, sessions[4], pick)).toEqual({ pct: 100, n: 4, day: 'Sunday' })
  })
  it('ignores sessions on other weekdays', () => {
    const wed = { id: 9, date: '2026-12-09', sprintCount: 5 }
    expect(versusUsual([...sessions, wed], wed, pick)).toBeNull()
  })
  it('is null with fewer than three others, or when the session lacks the figure', () => {
    expect(versusUsual(sessions.slice(0, 3), sessions[0], pick)).toBeNull()
    expect(versusUsual(sessions, sessions[5], pick)).toBeNull()
  })
})

describe('formatVersus', () => {
  it('uses a real minus sign, names the weekday sample, and words a zero', () => {
    expect(formatVersus({ pct: -38, n: 5, day: 'Sunday' })).toBe('\u221238% vs avg of 5 Sundays')
    expect(formatVersus({ pct: 8, n: 5, day: 'Wednesday' })).toBe('+8% vs avg of 5 Wednesdays')
    expect(formatVersus({ pct: 0, n: 5, day: 'Sunday' })).toBe('Same as avg of 5 Sundays')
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
