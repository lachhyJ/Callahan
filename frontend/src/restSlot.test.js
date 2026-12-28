import { describe, expect, it } from 'vitest'
import { breatherDescriptor, findHoldRow, nextSetDescriptor, restFromDescriptor } from './activeWorkout'
import { setSlotFields } from './utils/setSlot'

const set = (over = {}) => ({ weightKg: '40', reps: '8', type: 'Normal', completed: false, ...over })
const exercise = (name, sets, over = {}) => ({
  exerciseId: name, exerciseName: name, targetReps: '8', restSeconds: 120, isPerSide: false, supersetWithNext: false, sets, ...over,
})

describe('restFromDescriptor', () => {
  // The watch and the card are re-sent the set from this copy, so a field it
  // drops is lost at the first +15.
  it('keeps every field the watch is sent', () => {
    const due = nextSetDescriptor([exercise('Bulgarian Split Squat', [set(), set()], { isPerSide: true })])
    expect(due.canBreather).toBe(true)
    const rest = restFromDescriptor(due, { endAt: 1000, totalSeconds: 120 })
    expect(setSlotFields(rest)).toEqual(setSlotFields(due))
  })
})

describe('breatherDescriptor', () => {
  const session = [exercise('Squat', [set({ completed: true }), set()]), exercise('Curl', [set()])]

  it('counts down on the set that is due, whose own rest the card keeps', () => {
    const rest = breatherDescriptor(session, 0, 20)
    expect(rest).toMatchObject({
      exerciseName: 'Squat', nextSetNumber: 2, totalSets: 2, targetReps: '8',
      restSeconds: 20, cardRestSeconds: 120, restLabel: 'Breather',
    })
  })

  it('uses the pressed exercise, not the first one unfinished', () => {
    expect(breatherDescriptor(session, 1, 20).exerciseName).toBe('Curl')
  })

  it('says the workout is done when no set is left', () => {
    expect(breatherDescriptor([exercise('Squat', [set({ completed: true })])], 0, 20)).toMatchObject({ workoutDone: true, restSeconds: 20 })
  })
})

describe('findHoldRow', () => {
  const plank = exercise('Plank', [set(), set({ holdId: 5 })])

  it('follows the row when an exercise above it goes', () => {
    expect(findHoldRow([exercise('Squat', [set()]), plank], 5)).toEqual({ exIdx: 1, setIdx: 1 })
    expect(findHoldRow([plank], 5)).toEqual({ exIdx: 0, setIdx: 1 })
  })

  it('is null once the row is removed', () => {
    expect(findHoldRow([exercise('Squat', [set()])], 5)).toBeNull()
    expect(findHoldRow([plank], undefined)).toBeNull()
  })
})
