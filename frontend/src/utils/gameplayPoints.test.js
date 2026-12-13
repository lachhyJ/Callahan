import { describe, expect, it } from 'vitest'
import { standouts, summary } from './gameplayPoints'

const p = (durationSec, distanceM, highSpeedM, restSec = 0) => ({ durationSec, distanceM, highSpeedM, restSec })

describe('summary', () => {
  it('totals the points and takes the median rest without the line-up wait', () => {
    const points = [p(60, 100, 0, 900), p(120, 140, 0, 60), p(60, 120, 0, 200), p(60, 60, 0, 90)]
    expect(summary(points)).toEqual({ count: 4, liveSec: 300, distanceM: 420, metresPerMin: 84, highSpeedM: 0, avgHr: null, typicalRestSec: 90 })
  })

  it('has no typical rest with a single point', () => {
    expect(summary([p(60, 100, 0, 900)]).typicalRestSec).toBeNull()
  })

  it('weights heart rate by point length, skipping points with no reading', () => {
    const points = [{ ...p(60, 0, 10), avgHr: 150 }, { ...p(180, 0, 31), avgHr: 170 }, p(600, 0, 0)]
    expect(summary(points)).toMatchObject({ avgHr: 165, highSpeedM: 41 })
  })
})

describe('standouts', () => {
  it('finds the longest point and the one with most fast metres', () => {
    expect(standouts([p(60, 0, 5), p(150, 0, 20), p(90, 0, 80)])).toEqual({ longest: 1, hardest: 2 })
  })
})
