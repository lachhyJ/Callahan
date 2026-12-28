import { describe, expect, it } from 'vitest'
import { installStorageStub } from './test/storageStub'
import {
  blankSetRow, completedSetsFor, exerciseFromStart, kgToLbDisplay, lastCompletedWeightKg, lbToKgRoundedDown,
  loggedSummary, missedSetGaps, reRampWarmups, taperSetHint, upcomingWeightsKg,
} from './workoutRows'

installStorageStub()

const prev = (setOrder, weightKg, reps, setType = 'Normal') => ({ setOrder, weightKg, reps, setType, durationSeconds: null })
const start = (extra = {}) => exerciseFromStart({
  exerciseId: 1, exerciseName: 'Trap Bar Deadlift', targetSets: 3, warmupSets: 1, restSeconds: 150,
  workoutTemplateExerciseId: 9, previousSets: [prev(0, 20, 5, 'Warmup'), prev(1, 100, 4), prev(2, 100, 4, 'Drop')], ...extra,
})

describe('exerciseFromStart', () => {
  it('puts warm-ups first, prefills from last time and keeps its set types', () => {
    const { sets } = start()
    expect(sets.map((s) => [s.setOrder, s.type, s.reps])).toEqual([
      [0, 'Warmup', sets[0].reps], [1, 'Normal', '4'], [2, 'Drop', '4'], [3, 'Normal', ''],
    ])
    expect(sets.slice(1).map((s) => s.weightKg)).toEqual(['100', '100', ''])
    // The warm-up is worked out from today's weight, not copied from last time's 20.
    expect(Number(sets[0].weightKg)).toBeGreaterThan(20)
    expect(sets.some((s) => s.completed || s.weightIsUserEntered)).toBe(false)
  })

  it('offers as many working sets as were logged last time, and never fewer than planned', () => {
    const five = [0, 1, 2, 3, 4].map((o) => prev(o, 60, 8))
    expect(start({ warmupSets: 0, previousSets: five }).sets).toHaveLength(5)
    expect(start({ warmupSets: 0, previousSets: five.slice(0, 1) }).sets).toHaveLength(3)
  })

  it('fills a timed exercise with last time, then the plan', () => {
    const { sets } = start({
      isTimeBased: true, warmupSets: 0, targetSets: 2, targetDurationSeconds: 30,
      previousSets: [{ ...prev(0, 0, 0), durationSeconds: 25 }],
    })
    expect(sets.map((s) => [s.durationSeconds, s.weightKg, s.reps])).toEqual([['25', '', ''], ['30', '', '']])
  })
})

describe('changing rows', () => {
  it('an added set takes back what a deleted one had, then starts blank', () => {
    const ex = start({ warmupSets: 0, targetSets: 2, previousSets: [prev(0, 100, 4), prev(1, 90, 6, 'Drop')] })
    const back = blankSetRow({ ...ex, sets: ex.sets.slice(0, 1) })
    expect([back.weightKg, back.reps, back.type]).toEqual(['90', '6', 'Drop'])
    const extra = blankSetRow(ex)
    expect([extra.weightKg, extra.reps, extra.type, extra.setOrder]).toEqual(['', '', 'Normal', 2])
  })

  it('re-ramps grey warm-ups only', () => {
    const ex = start({ warmupSets: 2, previousSets: [] })
    const sets = ex.sets.map((s, i) => (i === 0 ? { ...s, weightKg: '33', weightIsUserEntered: true } : i === 2 ? { ...s, weightKg: '140' } : s))
    const after = reRampWarmups(ex, sets).sets
    expect(after[0].weightKg).toBe('33')
    expect(Number(after[1].weightKg)).toBeGreaterThan(33)
    expect(after.slice(2)).toEqual(sets.slice(2))
  })
})

describe('reading rows', () => {
  const row = (weightKg, reps, completed) => ({ weightKg, reps, durationSeconds: '', completed, type: 'Normal' })
  const sets = [row('60', '8', true), row('80', '8', false), row('', '', false), row('90', '5', false)]
  const ex = { exerciseName: 'Row', sets }

  it('finds what is on the bar and what is still to come', () => {
    expect(lastCompletedWeightKg(sets, 0)).toBeNull()
    expect(lastCompletedWeightKg(sets, 3)).toBe(60) // the unticked 80 was never loaded
    expect(upcomingWeightsKg(sets, 0)).toEqual([80, 90])
  })

  it('lists logged and missed sets', () => {
    expect(completedSetsFor(ex)).toEqual([sets[0]])
    expect(loggedSummary(ex)).toMatch(/60\s?kg × 8/)
    expect(loggedSummary({ ...ex, sets: sets.slice(1) })).toBeNull()
    expect(missedSetGaps([ex, { exerciseName: 'Done', sets: [sets[0]] }])).toEqual([{ name: 'Row', missing: 3 }])
  })
})

describe('taperSetHint', () => {
  const taper = { phase: 'taper', gymTargetPct: 0.6, keepPct: 1, accessoryPct: 0 }
  it.each([
    ['a main lift keeps its sets', { keepInTaper: true }, {}, 'Taper: keep all 4 sets, same load'],
    ['an accessory is skipped at nothing', { keepInTaper: false }, {}, 'Taper: skip this one today'],
    ['an accessory is cut down', { keepInTaper: false }, { accessoryPct: 0.5 }, 'Taper: try ~2 sets today'],
    ['a workout saved before the flag uses the overall cut', { keepInTaper: undefined }, {}, 'Taper: try ~2 sets today'],
    ['game day says nothing', { keepInTaper: true }, { phase: 'game_day' }, null],
    ['an added exercise says nothing', { workoutTemplateExerciseId: null }, {}, null],
  ])('%s', (_, ex, t, expected) => {
    expect(taperSetHint({ workoutTemplateExerciseId: 9, targetSets: 4, ...ex }, { ...taper, ...t })).toBe(expected)
  })
})

it('converts pounds down to the half kilo and back for display', () => {
  expect(lbToKgRoundedDown(100)).toBe(45)
  expect(kgToLbDisplay('45')).toBe('99.2')
  expect(kgToLbDisplay('')).toBe('')
})
