import { describe, it, expect } from 'vitest'
import { smoothSpeed, bucketStream, hrRuns, lapAt } from './clubStream'

describe('smoothSpeed', () => {
  it('flattens a lone spike but keeps a sustained burst near its height', () => {
    const t = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    const spike = smoothSpeed(t, [2, 2, 2, 2, 2, 10, 2, 2, 2, 2, 2])
    expect(spike[5]).toBeCloseTo(3.6) // (2+2+10+2+2)/5
    const burst = smoothSpeed(t, [2, 2, 7, 7, 7, 7, 7, 2, 2, 2, 2])
    expect(burst[4]).toBe(7)
  })
})

describe('bucketStream', () => {
  const stream = {
    t: [0, 1, 2, 3, 12, 13, 14, 100, 101],
    spd: [1, 1, 1, 1, 6, 6, 6, 2, 2],
    hr: [100, null, 110, 120, 150, 160, null, null, null],
  }

  it('keeps the speed peak and the HR mean per bucket, skipping null readings', () => {
    const [first] = bucketStream(stream, 10)
    expect(first[0].spd).toBe(1)
    expect(first[0].hr).toBe(110) // (100+110+120)/3
    expect(first[1].spd).toBe(6)
    expect(first[1].hr).toBe(155)
  })

  it('lifts the pen across a gap, and leaves hr null where a bucket had none', () => {
    const runs = bucketStream(stream, 10)
    expect(runs).toHaveLength(2) // 14 -> 100 is a gap
    expect(runs[1][0].hr).toBeNull()
    expect(hrRuns(runs)).toHaveLength(1)
  })

  it('works with no hr at all', () => {
    const runs = bucketStream({ t: [0, 1, 2], spd: [1, 2, 3] }, 30)
    expect(runs[0][0].hr).toBeNull()
    expect(hrRuns(runs)).toHaveLength(0)
  })
})

describe('lapAt', () => {
  const laps = [{ index: 1, startSec: 0, endSec: 60 }, { index: 2, startSec: 60, endSec: 120 }]
  it('places a boundary moment in the later lap and the final second in the last', () => {
    expect(lapAt(laps, 60).index).toBe(2)
    expect(lapAt(laps, 120).index).toBe(2)
    expect(lapAt(laps, 59).index).toBe(1)
    expect(lapAt(laps, 121)).toBeNull()
  })
})
