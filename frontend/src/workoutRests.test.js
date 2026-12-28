import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginEnding, bookRest, endWorkout, openWorkout, resumeWorkout } from './workoutRests'

// A schedule request can outlive the workout that sent it. The server starts a
// timer and forgets the workout ended whenever one lands, so what the phone does
// with the late reply decides whether the watch shows a rest for a finished workout.
describe('bookRest', () => {
  const REST = { exerciseName: 'Bench Press', nextSetNumber: 2, totalSets: 4 }
  let calls
  let replies

  // Schedule requests stay open until reply() answers the oldest one.
  const reply = (timerId) => replies.shift()({ ok: true, status: 200, json: async () => ({ timerId }), text: async () => JSON.stringify({ timerId }) })
  const sentAfterSchedule = () => calls.filter((c) => c !== 'schedule')

  beforeEach(() => {
    calls = []
    replies = []
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
    vi.stubGlobal('fetch', (url) => {
      const path = String(url).split('/api/resttimer/')[1]
      calls.push(path)
      if (path === 'schedule') return new Promise((resolve) => { replies.push(resolve) })
      return Promise.resolve({ ok: true, status: 204, json: async () => null, text: async () => '' })
    })
  })

  afterEach(() => {
    endWorkout(openWorkout())
    vi.unstubAllGlobals()
  })

  it('hands back the timer id while the workout runs', async () => {
    const booking = bookRest(openWorkout(), 90, REST, true)
    reply('t1')
    expect(await booking).toBe('t1')
    expect(sentAfterSchedule()).toEqual([])
  })

  it('cancels a timer that arrives while the save is in flight, and leaves the watch alone', async () => {
    const workout = openWorkout()
    const booking = bookRest(workout, 90, REST, true)
    beginEnding(workout)
    reply('t1')
    expect(await booking).toBeNull()
    expect(sentAfterSchedule()).toEqual(['cancel/t1'])
  })

  it('cancels a timer that arrives after the end, and tells the watch again', async () => {
    const workout = openWorkout()
    const booking = bookRest(workout, 90, REST, true)
    beginEnding(workout)
    endWorkout(workout)
    reply('t1')
    expect(await booking).toBeNull()
    expect(sentAfterSchedule().sort()).toEqual(['cancel/t1', 'progress/clear'])
  })

  it('books rests again after a failed save, without adopting one from before it', async () => {
    const workout = openWorkout()
    const before = bookRest(workout, 90, REST, true)
    beginEnding(workout)
    resumeWorkout(workout)
    const after = bookRest(workout, 80, REST, true)
    reply('old')
    reply('new')
    expect(await before).toBeNull()
    expect(await after).toBe('new')
    expect(sentAfterSchedule()).toEqual(['cancel/old'])
  })

  it('does not end the next workout when the last one\'s reply arrives late', async () => {
    const first = openWorkout()
    const late = bookRest(first, 90, REST, true)
    beginEnding(first)
    endWorkout(first)

    const second = openWorkout()
    second.resendSlot = vi.fn()
    const own = bookRest(second, 60, REST, true)
    reply('old')
    reply('new')
    expect(await late).toBeNull()
    expect(await own).toBe('new')
    expect(sentAfterSchedule()).toEqual(['cancel/old'])
    // The late request wiped the set the second workout had posted.
    expect(second.resendSlot).toHaveBeenCalledOnce()
  })
})

describe('openWorkout', () => {
  it('finds the same workout after leaving the page, and a new one after the end', () => {
    const workout = openWorkout()
    expect(openWorkout()).toBe(workout)
    beginEnding(workout)
    expect(openWorkout()).toBe(workout)
    endWorkout(workout)
    expect(openWorkout()).not.toBe(workout)
  })
})
