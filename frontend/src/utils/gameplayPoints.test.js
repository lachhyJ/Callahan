import { describe, expect, it } from 'vitest'
import { halves } from './gameplayPoints'

const p = (durationSec, distanceM, highSpeedM) => ({ durationSec, distanceM, highSpeedM })

describe('halves', () => {
  it('compares the first and last half, leaving out an odd middle point', () => {
    const points = [p(60, 100, 20), p(60, 140, 40), p(60, 999, 999), p(120, 120, 0), p(60, 60, 10)]
    expect(halves(points)).toEqual({
      first: { metresPerMin: 120, fastPerPoint: 30 },
      second: { metresPerMin: 60, fastPerPoint: 5 },
    })
  })

  it('says nothing for fewer than four points', () => {
    expect(halves([p(60, 100, 0), p(60, 100, 0), p(60, 100, 0)])).toBeNull()
  })
})
