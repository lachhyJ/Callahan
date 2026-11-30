import { describe, expect, it } from 'vitest'
import { inDayOrder } from './SessionList'

const ids = (list) => list.map(({ kind, item }) => `${kind}${item.id}`)

describe('inDayOrder', () => {
  it('puts the earliest session first, across workouts and activities', () => {
    const runs = [
      { id: 2, startTimeLocal: '2026-11-29T15:10:00' },
      { id: 1, startTimeLocal: '2026-11-29T13:00:00' },
    ]
    const workouts = [{ id: 9, startedAt: new Date(2026, 10, 29, 14, 0).toISOString() }]
    expect(ids(inDayOrder(workouts, runs))).toEqual(['r1', 'w9', 'r2'])
  })

  it('keeps a past-midnight session at the end of its training day', () => {
    const runs = [
      { id: 2, startTimeLocal: '2026-11-30T00:30:00' },
      { id: 1, startTimeLocal: '2026-11-29T18:00:00' },
    ]
    expect(ids(inDayOrder([], runs))).toEqual(['r1', 'r2'])
  })

  it('leaves untimed entries after timed ones, in their original order', () => {
    const runs = [{ id: 3 }, { id: 4, startTimeLocal: '2026-11-29T09:00:00' }, { id: 5 }]
    expect(ids(inDayOrder([], runs))).toEqual(['r4', 'r3', 'r5'])
  })
})
