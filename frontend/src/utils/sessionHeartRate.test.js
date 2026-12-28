import { describe, expect, it } from 'vitest'
import { exerciseBlocks, formatElapsed, hrDomain, hrSegments } from './sessionHeartRate'

const set = (exerciseId, name, at) => ({ exerciseId, exerciseName: name, completedAt: at })
const T = (sec) => new Date(Date.UTC(2026, 10, 24, 1, 0, sec)).toISOString()

describe('hrSegments', () => {
  it('keeps normally uneven spacing in one segment', () => {
    const segs = hrSegments({ t: [0, 1, 3, 7, 16, 30], hr: [80, 81, 82, 83, 84, 85] })
    expect(segs).toHaveLength(1)
    expect(segs[0]).toHaveLength(6)
  })

  it('lifts the pen across a gap longer than the threshold', () => {
    const segs = hrSegments({ t: [0, 2, 4, 40, 42], hr: [80, 81, 82, 90, 91] })
    expect(segs.map((s) => s.length)).toEqual([3, 2])
    expect(segs[1][0]).toEqual({ t: 40, bpm: 90 })
  })

  it('returns no segments for an empty stream', () => {
    expect(hrSegments({ t: [], hr: [] })).toEqual([])
  })
})

describe('hrDomain', () => {
  it('rounds to whole tens around the data', () => {
    const hr = Array.from({ length: 100 }, (_, i) => 62 + i) // 62..161
    expect(hrDomain(hr)).toEqual([60, 160])
  })

  it('ignores a lone implausible reading when setting the range', () => {
    const hr = [...Array.from({ length: 200 }, (_, i) => 70 + (i % 40)), 28]
    const [lo] = hrDomain(hr)
    expect(lo).toBe(70)
  })

  it('never returns a range narrower than 20 bpm', () => {
    const [lo, hi] = hrDomain([80, 80, 80])
    expect(hi - lo).toBeGreaterThanOrEqual(20)
  })
})

describe('exerciseBlocks', () => {
  it('makes one block per exercise, each ending on its final tick', () => {
    const blocks = exerciseBlocks([
      set(1, 'Squat', T(100)), set(1, 'Squat', T(300)),
      set(2, 'Row', T(500)), set(2, 'Row', T(700)),
    ])
    expect(blocks).toEqual([
      { label: 'Squat', startMs: null, endMs: Date.parse(T(300)) },
      { label: 'Row', startMs: Date.parse(T(300)), endMs: Date.parse(T(700)) },
    ])
  })

  it('merges interleaved exercises into one superset block', () => {
    const blocks = exerciseBlocks([
      set(1, 'Press', T(100)), set(2, 'Pull-up', T(160)),
      set(1, 'Press', T(260)), set(2, 'Pull-up', T(320)),
      set(3, 'Plank', T(500)),
    ])
    expect(blocks.map((b) => b.label)).toEqual(['Press + Pull-up', 'Plank'])
    expect(blocks[0].endMs).toBe(Date.parse(T(320)))
    expect(blocks[1].startMs).toBe(Date.parse(T(320)))
  })

  it('orders blocks by time, not by the order sets arrive in', () => {
    const blocks = exerciseBlocks([set(2, 'Row', T(500)), set(1, 'Squat', T(100))])
    expect(blocks.map((b) => b.label)).toEqual(['Squat', 'Row'])
  })

  it('ignores sets with no tick time, so an old session gets no blocks', () => {
    expect(exerciseBlocks([set(1, 'Squat', null), set(2, 'Row', undefined)])).toEqual([])
  })
})

describe('formatElapsed', () => {
  it('formats minutes and zero-padded seconds', () => {
    expect(formatElapsed(0)).toBe('0:00')
    expect(formatElapsed(65)).toBe('1:05')
    expect(formatElapsed(2527)).toBe('42:07')
    expect(formatElapsed(3600)).toBe('60:00')
    expect(formatElapsed(59.6)).toBe('1:00')
    expect(formatElapsed(-0.7)).toBe('0:00')
  })
})
