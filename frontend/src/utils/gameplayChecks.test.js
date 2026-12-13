import { describe, expect, it } from 'vitest'
import { describeCheck, findChecks } from './gameplayChecks'

const pt = (startSec, durationSec) => ({ startSec, durationSec })
const base = (extra = {}) => ({
  points: [pt(100, 100), pt(300, 110), pt(500, 90), pt(700, 100)],
  laps: [],
  flags: [],
  ...extra,
})

describe('findChecks', () => {
  it('finds nothing in a tidy block', () => {
    expect(findChecks({ analysis: base() })).toEqual([])
  })

  it('flags hard running in a rest against the point that follows it', () => {
    const [c] = findChecks({ analysis: base({ flags: [{ atSec: 260, mps: 6.84 }] }) })
    expect(c).toMatchObject({ key: 'rest:260', kind: 'rest', point: 2 })
    expect(describeCheck(c, String).title).toBe('Hard running in the rest before point 2')
    expect(describeCheck(c, String).detail).toContain('6.8 m/s')
  })

  it('flags a point over twice the usual length, and only past 150 s', () => {
    const long = base({ points: [pt(0, 100), pt(200, 110), pt(400, 90), pt(600, 300)] })
    expect(findChecks({ analysis: long })).toMatchObject([{ key: 'long:600', point: 4, usualSec: 105 }])
    const notLongEnough = base({ points: [pt(0, 40), pt(100, 40), pt(200, 40), pt(300, 120)] })
    expect(findChecks({ analysis: notLongEnough })).toEqual([])
    // Too few points to say what usual is.
    expect(findChecks({ analysis: base({ points: [pt(0, 60), pt(100, 600)] }) })).toEqual([])
  })

  it('lists short presses, and orders everything with a moment by time', () => {
    const analysis = base({
      laps: [{ kind: 'short', startSec: 400, durationSec: 12 }, { kind: 'point', startSec: 100, durationSec: 100 }],
      flags: [{ atSec: 650, mps: 6 }, { atSec: 50, mps: 7 }],
    })
    expect(findChecks({ analysis }).map((c) => c.key)).toEqual(['rest:50', 'short:400', 'rest:650'])
  })

  it('flags counts that disagree by two or more, and more points than the game had', () => {
    expect(findChecks({ analysis: base(), gpsPoints: 5 })).toEqual([])
    expect(findChecks({ analysis: base(), gpsPoints: 6 }).map((c) => c.key)).toEqual(['count'])
    expect(findChecks({ analysis: base(), scoreTotal: 4 })).toEqual([])
    expect(findChecks({ analysis: base(), scoreTotal: 3 }).map((c) => c.key)).toEqual(['over'])
  })
})
