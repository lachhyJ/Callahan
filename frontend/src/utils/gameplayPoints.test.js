import { describe, expect, it } from 'vitest'
import { halves, restComparison, standouts, summary, withWarnings } from './gameplayPoints'

const p = (durationSec, distanceM, highSpeedM, restSec = 0) => ({ durationSec, distanceM, highSpeedM, restSec })

describe('summary', () => {
  it('totals the points and takes the median rest without the line-up wait', () => {
    const points = [p(60, 100, 0, 900), p(120, 140, 0, 60), p(60, 120, 0, 200), p(60, 60, 0, 90)]
    expect(summary(points)).toEqual({ count: 4, liveSec: 300, distanceM: 420, metresPerMin: 84, typicalRestSec: 90 })
  })

  it('has no typical rest with a single point', () => {
    expect(summary([p(60, 100, 0, 900)]).typicalRestSec).toBeNull()
  })
})

describe('halves', () => {
  it('compares the first and last half, leaving out an odd middle point', () => {
    const points = [p(60, 100, 20), p(60, 140, 40), p(60, 999, 999), p(120, 120, 0), p(60, 60, 10)]
    expect(halves(points)).toEqual({
      first: { metresPerMin: 120, fastPerPoint: 30 },
      second: { metresPerMin: 60, fastPerPoint: 5 },
      verdict: 'faded',
      marked: false,
    })
  })

  it.each([
    [95, 'held'],
    [94, 'faded'],
    [105, 'held'],
    [106, 'picked up'],
  ])('reads %i m/min after 100 as %s', (second, verdict) => {
    expect(halves([p(60, 100, 0), p(60, 100, 0), p(60, second, 0), p(60, second, 0)]).verdict).toBe(verdict)
  })

  it('splits at half time when it was marked, and drops the line-up wait after it', () => {
    const second = (m) => ({ ...p(60, m, 0, 500), secondHalf: true })
    const points = [p(60, 100, 0, 900), p(60, 100, 0, 60), p(60, 100, 0, 80), second(50), second(50)]
    expect(halves(points)).toMatchObject({ first: { metresPerMin: 100 }, second: { metresPerMin: 50 }, marked: true })
    expect(summary(points).typicalRestSec).toBe(80)
    expect(halves(points.slice(0, 4))).toBeNull()
  })

  it('says nothing for fewer than four points', () => {
    expect(halves([p(60, 100, 0), p(60, 100, 0), p(60, 100, 0)])).toBeNull()
  })
})

describe('standouts', () => {
  it('finds the longest point and the one with most fast metres', () => {
    expect(standouts([p(60, 0, 5), p(150, 0, 20), p(90, 0, 80)])).toEqual({ longest: 1, hardest: 2 })
  })
})

describe('restComparison', () => {
  it('splits points by the rest before them, ignoring the first and an odd middle one', () => {
    const points = [p(60, 999, 999, 900), p(60, 80, 10, 200), p(60, 120, 40, 30), p(60, 100, 20, 50), p(60, 60, 0, 300), p(60, 999, 999, 100)]
    expect(restComparison(points)).toEqual({
      shorter: { metresPerMin: 110, fastPerPoint: 30, restSec: 40, count: 2 },
      longer: { metresPerMin: 70, fastPerPoint: 5, restSec: 250, count: 2 },
    })
  })

  it('says nothing for fewer than four rests', () => {
    expect(restComparison([p(1, 1, 1), p(1, 1, 1), p(1, 1, 1), p(1, 1, 1)])).toBeNull()
  })
})

describe('withWarnings', () => {
  it('places each warning where it happened, including both ends', () => {
    const rows = [{ startSec: 100 }, { startSec: 200 }]
    const flags = [{ atSec: 250 }, { atSec: 50 }, { atSec: 150 }]
    expect(withWarnings(rows, flags)).toEqual([
      { warning: { atSec: 50 } }, { row: rows[0] }, { warning: { atSec: 150 } }, { row: rows[1] }, { warning: { atSec: 250 } },
    ])
  })
})
