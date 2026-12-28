import { beforeEach, describe, expect, it } from 'vitest'
import {
  unfinishedElsewhere,
  setRowName,
  earliestStartedAt,
  restoreStartedAt,
  saveActiveWorkout,
  clearActiveWorkout,
  isTimeSet,
  nextSetDescriptor,
  restDescriptorAfterSet,
  upcomingDescriptors,
  supersetGroupBounds,
  supersetGroupLabel,
  suppressesRest,
  nextIncompleteInGroup,
  showsBreather,
  autofillHint,
  isSupersetRestOwner,
  isSupersetGroupConfigOwner,
  advanceHold,
  holdBeepTimes,
  applyNativeCompletions,
  refreshedRestSlot,
  watchSlotStale,
  unusedPreviousSet,
  noteTapHandledByPointer,
  consumeClickAfterPointerTap,
  CLICK_DEDUPE_MS,
  canMoveSetRow,
  moveSetRow,
  insertIndexForPrevious,
  rememberRemovedWarmup,
  takeRemovedWarmup,
  warmupInsertIndex,
} from './activeWorkout'
import { installStorageStub } from './test/storageStub'

// The suite runs on plain node by deliberate choice (see vite.config.js), and
// the only browser global this module touches is localStorage — so stub that
// rather than pulling in jsdom for one key/value store. `window` is needed too:
// persistedSlot dispatches a change event on every save.
installStorageStub()
globalThis.window = { dispatchEvent: () => {}, addEventListener: () => {}, removeEventListener: () => {} }
globalThis.Event = class { constructor(type) { this.type = type } }

const KEY = 'callahan_active_workout'
const LATER = new Date('2026-09-05T01:07:40Z')
const EARLIER = new Date('2026-09-04T23:43:00Z')

function bank(state) {
  localStorage.setItem(KEY, JSON.stringify(state))
}

beforeEach(() => localStorage.clear())

describe('restoreStartedAt', () => {
  it('returns the banked start for a matching session', () => {
    bank({ templateId: 3, startedAt: EARLIER.toISOString() })
    expect(restoreStartedAt(3, LATER)).toEqual(EARLIER)
  })

  it('falls back when nothing is banked', () => {
    expect(restoreStartedAt(3, LATER)).toEqual(LATER)
  })

  it('falls back when the banked session is a different template', () => {
    bank({ templateId: 9, startedAt: EARLIER.toISOString() })
    expect(restoreStartedAt(3, LATER)).toEqual(LATER)
  })

  it('handles the custom (template-less) session key', () => {
    bank({ templateId: 'custom', startedAt: EARLIER.toISOString() })
    expect(restoreStartedAt('custom', LATER)).toEqual(EARLIER)
    expect(restoreStartedAt(3, LATER)).toEqual(LATER)
  })

  // Both of these used to produce an Invalid Date that threw out of the
  // persist effect on .toISOString().
  it('falls back on a slot written before startedAt existed', () => {
    bank({ templateId: 3 })
    expect(restoreStartedAt(3, LATER)).toEqual(LATER)
  })

  // Not covered by the Invalid Date guard: `new Date(null)` is the epoch, which
  // is a perfectly valid date. Without the explicit emptiness check that would
  // pin the session's start to 1970 and, via earliestStartedAt, keep it there.
  it('falls back on a null start time rather than returning the epoch', () => {
    bank({ templateId: 3, startedAt: null })
    expect(restoreStartedAt(3, LATER)).toEqual(LATER)
    expect(earliestStartedAt(3, LATER)).toEqual(LATER)
  })

  it('falls back on a corrupted start time', () => {
    bank({ templateId: 3, startedAt: 'not-a-date' })
    expect(restoreStartedAt(3, LATER)).toEqual(LATER)
  })

  it('survives an unparseable slot', () => {
    localStorage.setItem(KEY, '{oh no')
    expect(restoreStartedAt(3, LATER)).toEqual(LATER)
  })
})

describe('earliestStartedAt', () => {
  // The case the guard exists for: a remount mid-session offering `now`.
  it('keeps the banked start when the candidate is later', () => {
    bank({ templateId: 3, startedAt: EARLIER.toISOString() })
    expect(earliestStartedAt(3, LATER)).toEqual(EARLIER)
  })

  it('accepts a candidate that is earlier than what is banked', () => {
    bank({ templateId: 3, startedAt: LATER.toISOString() })
    expect(earliestStartedAt(3, EARLIER)).toEqual(EARLIER)
  })

  it('uses the candidate when nothing is banked', () => {
    expect(earliestStartedAt(3, LATER)).toEqual(LATER)
  })

  it('does not borrow a start time from a different session', () => {
    bank({ templateId: 9, startedAt: EARLIER.toISOString() })
    expect(earliestStartedAt(3, LATER)).toEqual(LATER)
  })

  it('is stable across repeated persists', () => {
    bank({ templateId: 3, startedAt: EARLIER.toISOString() })
    let start = earliestStartedAt(3, LATER)
    for (let i = 0; i < 5; i++) {
      saveActiveWorkout({ templateId: 3, startedAt: start.toISOString(), exercises: [] })
      start = earliestStartedAt(3, new Date(LATER.getTime() + i * 60000))
    }
    expect(start).toEqual(EARLIER)
  })
})

describe('clearActiveWorkout', () => {
  it('lets the next session start fresh', () => {
    bank({ templateId: 3, startedAt: EARLIER.toISOString() })
    clearActiveWorkout()
    expect(earliestStartedAt(3, LATER)).toEqual(LATER)
  })
})

// A set row as the page holds it; only the fields the descriptors read.
function set(weightKg, reps, completed = false) {
  return { weightKg: String(weightKg), reps: String(reps), completed }
}

function exercise(name, restSeconds, targetReps, sets) {
  return { exerciseName: name, restSeconds, targetReps, sets }
}

describe('nextSetDescriptor following', () => {
  function session() {
    return [
      exercise('Bench Press', 120, '6', [set(80, 6, true), set(80, 6, false)]),
      exercise('Barbell Row', 90, '8', [set(60, 8, false), set(60, 8, false)]),
    ]
  }

  it('is null while the pointed set is not the exercise\'s last', () => {
    const ex = session()
    ex[0].sets[0].completed = false
    expect(nextSetDescriptor(ex).following).toBeNull()
  })

  it('previews the next exercise (with its own rest) on the exercise\'s last set', () => {
    const d = nextSetDescriptor(session())
    expect(d.exerciseName).toBe('Bench Press')
    expect(d.following).toMatchObject({
      exerciseName: 'Barbell Row',
      nextSetNumber: 1,
      totalSets: 2,
      restSeconds: 90,
    })
  })

  it('flags workoutDone on the last set of the whole session', () => {
    const ex = session()
    ex[0].sets[1].completed = true
    ex[1].sets[0].completed = true
    expect(nextSetDescriptor(ex).following).toEqual({ workoutDone: true })
  })

  it('keeps the card\'s own rest separate from the running rest on rollover', () => {
    const ex = session()
    ex[0].sets[1].completed = true
    const d = restDescriptorAfterSet(ex, 0, 1)
    expect(d.restSeconds).toBe(120) // Bench's rest, running now
    expect(d.cardRestSeconds).toBe(90) // Row's, for the set the card points at
  })
})

describe('restDescriptorAfterSet', () => {
  // Two exercises, three working sets each. Bench is done bar its last set.
  function session() {
    return [
      exercise('Bench Press', 120, '6', [
        set(80, 6, true),
        set(80, 6, true),
        set(80, 6, false),
      ]),
      exercise('Barbell Row', 90, '8', [
        set(60, 8, false),
        set(60, 8, false),
        set(60, 8, false),
      ]),
    ]
  }

  it('points at the next set of the same exercise when one is left', () => {
    const ex = session()
    // Set 2 has just been ticked (both callers pass the post-tick array), set 3 is still to go.
    const d = restDescriptorAfterSet(ex, 0, 1)
    expect(d.exerciseName).toBe('Bench Press')
    expect(d.nextSetNumber).toBe(3)
    expect(d.totalSets).toBe(3)
    expect(d.restSeconds).toBe(120)
  })

  it('names the first unticked set when a warm-up was moved above ticked working sets', () => {
    const ex = session()
    ex[0].sets = [{ ...set(40, 5), type: 'Warmup' }, set(80, 6, true), set(80, 6, true), set(85, 6, false)]
    const d = restDescriptorAfterSet(ex, 0, 2) // just ticked index 2; the warm-up is still open
    expect(d.nextSetNumber).toBe(1)
    expect(d.warmupSets).toBe(1)
    expect(d.targetWeightKg).toBe('40')
    expect(d.totalSets).toBe(4)
    // and it agrees with what the ambient card would say after the same tick
    expect(d).toMatchObject({ nextSetNumber: nextSetDescriptor(ex).nextSetNumber, targetWeightKg: nextSetDescriptor(ex).targetWeightKg })
  })

  it('does the same for a restored warm-up inserted above ticked rows', () => {
    const ex = session()
    ex[0].sets = [set(80, 6, true), { ...set(40, 5), type: 'Warmup' }, set(80, 6, true), set(85, 6, false)]
    const d = restDescriptorAfterSet(ex, 0, 2)
    expect(d.nextSetNumber).toBe(2)
    expect(d.targetWeightKg).toBe('40')
  })

  it('rolls over to the first set of the next exercise after the last set', () => {
    const ex = session()
    ex[0].sets[2].completed = true // ticking Bench's last set
    const d = restDescriptorAfterSet(ex, 0, 2)
    expect(d.exerciseName).toBe('Barbell Row')
    expect(d.nextSetNumber).toBe(1)
    expect(d.totalSets).toBe(3)
    expect(d.targetReps).toBe('8')
    expect(d.targetWeightKg).toBe('60')
    // the rest belongs to the exercise just finished (Bench 120), not the one
    // about to be worked (Row 90)
    expect(d.restSeconds).toBe(120)
  })

  it('describes a timed hold by its duration, with per-side suffix', () => {
    const ex = [
      { ...exercise('Bench Press', 120, '6', [set(80, 6, true)]) },
      {
        ...exercise('Single Leg Balance', 60, '', [
          { weightKg: '', reps: '', durationSeconds: '30', completed: false },
        ]),
        isTimeBased: true,
        isPerSide: true,
      },
    ]
    const d = restDescriptorAfterSet(ex, 0, 0)
    expect(d.exerciseName).toBe('Single Leg Balance')
    expect(d.holdLabel).toBe('30s/side')
    ex[1].isPerSide = false
    expect(restDescriptorAfterSet(ex, 0, 0).holdLabel).toBe('30s')
    ex[1].isTimeBased = false
    expect(restDescriptorAfterSet(ex, 0, 0).holdLabel).toBe('')
  })

  it('returns an over-the-end descriptor after the last set of the last exercise', () => {
    const ex = session()
    ex[0].sets = ex[0].sets.map((s) => ({ ...s, completed: true }))
    ex[1].sets = ex[1].sets.map((s) => ({ ...s, completed: true }))
    const d = restDescriptorAfterSet(ex, 1, 2)
    expect(d.exerciseName).toBe('Barbell Row')
    expect(d.nextSetNumber).toBe(4)
    expect(d.totalSets).toBe(3)
    expect(d.nextSetNumber).toBeGreaterThan(d.totalSets) // native renders "Last set done"
    expect(d.workoutDone).toBe(true)
  })

  it('does not mark the workout done while a later exercise still has work', () => {
    const ex = session()
    ex[0].sets[2].completed = true
    expect(restDescriptorAfterSet(ex, 0, 2).workoutDone).toBeUndefined()
  })

  it('does not mark the workout done mid-exercise', () => {
    const ex = session()
    ex[1].sets[0].completed = true
    expect(restDescriptorAfterSet(ex, 1, 0).workoutDone).toBeUndefined()
  })

  it('skips a fully-completed exercise to reach the next one with work left', () => {
    const ex = [
      exercise('A', 100, '5', [set(50, 5, true)]),
      exercise('B', 110, '5', [set(55, 5, true)]),
      exercise('C', 120, '5', [set(60, 5, false), set(60, 5, false)]),
    ]
    const d = restDescriptorAfterSet(ex, 0, 0)
    expect(d.exerciseName).toBe('C')
    expect(d.nextSetNumber).toBe(1)
    expect(d.restSeconds).toBe(100) // A's own rest, the exercise just ticked
  })
})

describe('superset grouping', () => {
  // E/F/G run as one superset: E and F carry the link, G ends it. A/D are lone.
  function gymOne() {
    return [
      { ...exercise('Trap Bar', 150, '4', [set(120, 4, true), set(120, 4, false)]), supersetWithNext: false },
      { ...exercise('Pull-Ups', 60, '3', [set(0, 3, false), set(0, 3, false)]), supersetWithNext: true },
      { ...exercise('Calf Raise', 60, '12', [set(20, 12, false), set(20, 12, false)]), supersetWithNext: true },
      { ...exercise('Copenhagen', 60, '20', [set(0, 20, false), set(0, 20, false)]), supersetWithNext: false },
      { ...exercise('Hip Thrust', 90, '8', [set(60, 8, false)]), supersetWithNext: false },
    ]
  }

  it('supersetGroupLabel is plain with one group and lettered with several', () => {
    const one = gymOne()
    expect(supersetGroupLabel(one, 1)).toBe('Superset')
    const two = [
      { ...one[0], supersetWithNext: true }, { ...one[0], supersetWithNext: false },
      { ...one[1], supersetWithNext: true }, { ...one[1], supersetWithNext: false },
      { ...one[3], supersetWithNext: false },
    ]
    expect(supersetGroupLabel(two, 0)).toBe('Superset A')
    expect(supersetGroupLabel(two, 1)).toBe('Superset A')
    expect(supersetGroupLabel(two, 2)).toBe('Superset B')
    expect(supersetGroupLabel(two, 3)).toBe('Superset B')
  })

  it('supersetGroupBounds spans the whole E/F/G run from any member', () => {
    const ex = gymOne()
    expect(supersetGroupBounds(ex, 1)).toEqual([1, 3])
    expect(supersetGroupBounds(ex, 2)).toEqual([1, 3])
    expect(supersetGroupBounds(ex, 3)).toEqual([1, 3])
  })

  it('supersetGroupBounds returns a lone exercise as its own span', () => {
    const ex = gymOne()
    expect(supersetGroupBounds(ex, 0)).toEqual([0, 0])
    expect(supersetGroupBounds(ex, 4)).toEqual([4, 4])
  })

  it('suppressesRest is true for every member but the last', () => {
    const ex = gymOne()
    expect(ex.map((_, i) => suppressesRest(ex, i))).toEqual([false, true, true, false, false])
  })

  it('rest after a non-last member still resolves a descriptor (caller suppresses the timer)', () => {
    // The page checks suppressesRest before arming a timer; restDescriptorAfterSet
    // itself stays total so the Live Activity sync can always describe "next".
    const ex = gymOne()
    ex[1].sets[0].completed = true // ticked Pull-Ups set 1
    const d = restDescriptorAfterSet(ex, 1, 0)
    // Rotates forward to the next member in the group (Calf Raise) rather
    // than rescanning from the group's top back onto Pull-Ups itself.
    expect(d.exerciseName).toBe('Calf Raise')
    expect(d.nextSetNumber).toBe(1)
    // Calf Raise isn't the group's last member (Copenhagen still has work),
    // so the lock-screen "Set done" button must not fire a rest off this
    // descriptor either.
    expect(d.isLastInSuperset).toBe(false)
  })

  it('a descriptor pointing at the group\'s last member is flagged for a rest', () => {
    const ex = gymOne()
    // Pull-Ups and Calf Raise fully done, leaving Copenhagen (the group's last
    // member — it's the one without supersetWithNext) as the next unticked set.
    ex[1].sets = ex[1].sets.map((s) => ({ ...s, completed: true }))
    ex[2].sets = ex[2].sets.map((s) => ({ ...s, completed: true }))
    const d = nextSetDescriptor(ex, 1)
    expect(d.exerciseName).toBe('Copenhagen')
    expect(d.isLastInSuperset).toBe(true)
  })

  it('a descriptor pointing at a non-last member is not flagged for a rest', () => {
    const ex = gymOne()
    const d = nextSetDescriptor(ex, 1) // lands on Pull-Ups, which isn't the group's last member
    expect(d.exerciseName).toBe('Pull-Ups')
    expect(d.isLastInSuperset).toBe(false)
  })

  it('rest off the last member points back at the top of the group for the next round', () => {
    const ex = gymOne()
    // Round 1 done for E/F/G; ticking G's set 1.
    ex[1].sets[0].completed = true
    ex[2].sets[0].completed = true
    ex[3].sets[0].completed = true
    const d = restDescriptorAfterSet(ex, 3, 0)
    expect(d.exerciseName).toBe('Pull-Ups') // group's first member, round 2
    expect(d.nextSetNumber).toBe(2)
    // More than one member still has work, so the group's shared config
    // applies — gymOne never sets supersetRestSeconds, so this is the
    // app-wide default (90), not any individual member's own restSeconds.
    expect(d.restSeconds).toBe(90)
  })

  it('once the whole group is done the rest rolls on to the next exercise', () => {
    const ex = gymOne()
    for (const i of [1, 2, 3]) ex[i].sets = ex[i].sets.map((s) => ({ ...s, completed: true }))
    const d = restDescriptorAfterSet(ex, 3, 1)
    expect(d.exerciseName).toBe('Hip Thrust')
    expect(d.nextSetNumber).toBe(1)
  })

  // Uneven set counts: Pull-Ups gets 5 sets, Calf Raise and Copenhagen only 3.
  // Once the two 3-set members are exhausted, Pull-Ups' own remaining sets
  // are the only work left in the group. All sets start incomplete; each
  // test ticks whatever it needs.
  // Distinct restSeconds per member (45/60/90) so tests can actually tell
  // whose duration ends up used, rather than every member coincidentally
  // sharing one value.
  function unevenGym() {
    return [
      { ...exercise('Pull-Ups', 45, '3', [0, 1, 2, 3, 4].map(() => set(0, 3, false))), supersetWithNext: true },
      { ...exercise('Calf Raise', 60, '12', [0, 1, 2].map(() => set(20, 12, false))), supersetWithNext: true },
      { ...exercise('Copenhagen', 90, '20', [0, 1, 2].map(() => set(0, 20, false))), supersetWithNext: false },
    ]
  }

  it('a member earlier in the group still suppresses while a later one has work left', () => {
    const ex = unevenGym()
    // Pull-Ups' 1st set: Calf Raise/Copenhagen both still owe this round.
    expect(suppressesRest(ex, 0, 0)).toBe(true)
  })

  it('the last member standing rests on its own duration once everyone else is exhausted', () => {
    const ex = unevenGym()
    ex[1].sets = ex[1].sets.map((s) => ({ ...s, completed: true })) // Calf Raise done
    ex[2].sets = ex[2].sets.map((s) => ({ ...s, completed: true })) // Copenhagen done
    ex[0].sets[0].completed = true
    ex[0].sets[1].completed = true
    ex[0].sets[2].completed = true
    // Pull-Ups' 4th set (index 3): Calf Raise and Copenhagen have no set at
    // that index at all, so nobody is left to rotate to.
    expect(suppressesRest(ex, 0, 3)).toBe(false)
    // Pull-Ups is now the sole active member, so its own restSeconds (45)
    // applies — not the group's shared supersetRestSeconds, which only
    // governs while more than one member still has work.
    const d = restDescriptorAfterSet(ex, 0, 3)
    expect(d.restSeconds).toBe(45)
  })

  it('the rest-timer/Live Activity descriptor rotates the same way the on-screen scroll does', () => {
    const ex = unevenGym()
    ex[0].sets[0].completed = true // ticked Pull-Ups set 1
    const d = restDescriptorAfterSet(ex, 0, 0)
    expect(d.exerciseName).toBe('Calf Raise')
  })

  it('the round-closing rest uses the group\'s shared config while more than one member is active', () => {
    const ex = unevenGym()
    // Round 1: Pull-Ups, Calf Raise done; Copenhagen (90s) closes the round.
    // Pull-Ups still has 4 sets left, so more than one member is active.
    ex[0].sets[0].completed = true
    ex[1].sets[0].completed = true
    const d = restDescriptorAfterSet(ex, 2, 0)
    expect(d.exerciseName).toBe('Pull-Ups') // next round, back to the top
    // Not Copenhagen's own 90s, nor Pull-Ups' own 45s — unevenGym never sets
    // supersetRestSeconds, so this is the app-wide default.
    expect(d.restSeconds).toBe(90)
  })

  it('the group\'s own supersetRestSeconds is used when set, while more than one member is active', () => {
    const ex = unevenGym()
    ex[0].supersetRestSeconds = 75 // set on the group's first member
    ex[0].sets[0].completed = true
    ex[1].sets[0].completed = true
    const d = restDescriptorAfterSet(ex, 2, 0)
    expect(d.restSeconds).toBe(75)
  })

  it('isSupersetGroupConfigOwner is true only for the group\'s first member, regardless of completion state', () => {
    const ex = unevenGym()
    expect(ex.map((_, i) => isSupersetGroupConfigOwner(ex, i))).toEqual([true, false, false])
    // Fixed positional fact — doesn't move even once Pull-Ups is exhausted.
    ex[0].sets = ex[0].sets.map((s) => ({ ...s, completed: true }))
    expect(isSupersetGroupConfigOwner(ex, 0)).toBe(true)
    const lone = gymOne()
    expect(isSupersetGroupConfigOwner(lone, 0)).toBe(false) // not in a group at all
  })

  // The case that actually distinguishes "current owner" from a permanent
  // "always the first member": here the FIRST member is the short one, and
  // it's exhausted first while the second, longer member still has sets left
  // — exactly the scenario a real gym session hit (3 sets/45s into 5
  // sets/150s). Ownership must shift to the second member once the first is
  // done, not keep using the first member's now-irrelevant duration.
  function firstMemberExhaustedFirstGym() {
    return [
      { ...exercise('Exercise 1', 45, '8', [0, 1, 2].map(() => set(20, 8, false))), supersetWithNext: true },
      { ...exercise('Exercise 2', 150, '5', [0, 1, 2, 3, 4].map(() => set(40, 5, false))), supersetWithNext: false },
    ]
  }

  it('rest ownership shifts to the next member once an earlier one is exhausted', () => {
    const ex = firstMemberExhaustedFirstGym()
    ex[0].sets = ex[0].sets.map((s) => ({ ...s, completed: true })) // Exercise 1 fully done
    ex[1].sets[0].completed = true
    ex[1].sets[1].completed = true
    ex[1].sets[2].completed = true
    expect(isSupersetRestOwner(ex, 0)).toBe(false)
    expect(isSupersetRestOwner(ex, 1)).toBe(true)
    // Exercise 2's own remaining sets (4th here) rest on its own 150s, not
    // Exercise 1's leftover 45s.
    expect(suppressesRest(ex, 1, 3)).toBe(false)
    const d = restDescriptorAfterSet(ex, 1, 2)
    expect(d.restSeconds).toBe(150)
  })

  it('isSupersetRestOwner is false for every group member while more than one is active (and true for any lone exercise)', () => {
    const ex = unevenGym() // Pull-Ups, Calf Raise, Copenhagen — all still active
    expect(ex.map((_, i) => isSupersetRestOwner(ex, i))).toEqual([false, false, false])
    const lone = gymOne()
    expect(isSupersetRestOwner(lone, 0)).toBe(true) // Trap Bar, not in a group
    expect(isSupersetRestOwner(lone, 4)).toBe(true) // Hip Thrust, not in a group
  })
})

describe('setRowName', () => {
  const sets = ['Warmup', 'Warmup', 'Normal', 'Drop', 'Normal'].map((type) => ({ type }))
  it.each([
    [1, 'warm-up set 2'],
    [2, 'set 1'],
    [4, 'set 3'],
  ])('names row %i as the screen numbers it', (setIdx, expected) => {
    expect(setRowName(sets, setIdx)).toBe(expected)
  })
})

describe('isTimeSet', () => {
  it('is true only when durationSeconds carries a value', () => {
    expect(isTimeSet({ durationSeconds: 20 })).toBe(true)
    expect(isTimeSet({ durationSeconds: '20' })).toBe(true)
    expect(isTimeSet({ durationSeconds: 0 })).toBe(true) // an explicit zero is still a time set
    expect(isTimeSet({ durationSeconds: '' })).toBe(false)
    expect(isTimeSet({ durationSeconds: null })).toBe(false)
    expect(isTimeSet({ reps: '8' })).toBe(false)
  })
})

describe('nextSetDescriptor', () => {
  it('returns the first exercise with an unticked set', () => {
    const ex = [
      exercise('A', 100, '5', [set(50, 5, true), set(50, 5, false)]),
      exercise('B', 110, '5', [set(55, 5, false)]),
    ]
    const d = nextSetDescriptor(ex)
    expect(d.exerciseName).toBe('A')
    expect(d.nextSetNumber).toBe(2)
  })

  it('returns null when every set is done', () => {
    const ex = [exercise('A', 100, '5', [set(50, 5, true)])]
    expect(nextSetDescriptor(ex)).toBeNull()
  })
})

describe('advanceHold', () => {
  const T0 = 1_000_000
  const perSide = { isPerSide: true }
  const single = { isPerSide: false }
  // A side-1 hold, 30s target, 8s configured gap, due now.
  const side1 = { exIdx: 0, setIdx: 0, phase: 'hold', side: 1, targetSeconds: 30, delaySeconds: 8, endsAt: T0 }

  it('returns null while time remains on the current phase', () => {
    expect(advanceHold({ ...side1, endsAt: T0 + 5000 }, perSide, T0)).toBeNull()
  })

  it('side 1 ending on a per-side exercise beeps and opens the gap', () => {
    const step = advanceHold(side1, perSide, T0)
    expect(step).toMatchObject({ type: 'advance', beep: true })
    expect(step.holdTimer).toMatchObject({ phase: 'gap', side: 1, endsAt: T0 + 8000 })
  })

  it('the gap ending beeps again and starts side 2 for the full target', () => {
    const gap = { ...side1, phase: 'gap', endsAt: T0 }
    const step = advanceHold(gap, perSide, T0)
    expect(step).toMatchObject({ type: 'advance', beep: true })
    expect(step.holdTimer).toMatchObject({ phase: 'hold', side: 2, endsAt: T0 + 30_000 })
  })

  it('side 2 ending finishes the set with the target seconds', () => {
    const step = advanceHold({ ...side1, side: 2, endsAt: T0 }, perSide, T0)
    expect(step).toEqual({ type: 'finish', beep: true, seconds: 30 })
  })

  it('a zero delay skips the gap: side 1 goes straight to side 2 with one beep', () => {
    const step = advanceHold({ ...side1, delaySeconds: 0 }, perSide, T0)
    expect(step.holdTimer).toMatchObject({ phase: 'hold', side: 2, endsAt: T0 + 30_000 })
  })

  it('a non-per-side hold just finishes when it hits zero', () => {
    const step = advanceHold({ ...side1, delaySeconds: 0 }, single, T0)
    expect(step).toEqual({ type: 'finish', beep: true, seconds: 30 })
  })

  it('chains the next phase from when this one was due, not from a late wake-up', () => {
    // Phone locked through the end of side 1; the webview resumes 12s late.
    const step = advanceHold(side1, perSide, T0 + 12_000)
    expect(step.holdTimer).toMatchObject({ phase: 'gap', endsAt: T0 + 8000 })
  })
})

describe('holdBeepTimes', () => {
  const T0 = 5_000_000
  it('a single hold beeps once, at the end', () => {
    expect(holdBeepTimes(T0, 30)).toEqual([T0 + 30_000])
  })

  it('per-side with a gap: end of side 1, end of gap, end of side 2', () => {
    expect(holdBeepTimes(T0, 30, { isPerSide: true, delaySeconds: 8 }))
      .toEqual([T0 + 30_000, T0 + 38_000, T0 + 68_000])
  })

  it('per-side with no gap: the one beep ends side 1 and starts side 2', () => {
    expect(holdBeepTimes(T0, 30, { isPerSide: true, delaySeconds: 0 }))
      .toEqual([T0 + 30_000, T0 + 60_000])
  })

  it('agrees with advanceHold phase for phase', () => {
    const ex = { isPerSide: true }
    let h = { phase: 'hold', side: 1, targetSeconds: 30, delaySeconds: 8, endsAt: T0 + 30_000 }
    const beeps = []
    for (let i = 0; i < 4; i++) {
      const step = advanceHold(h, ex, h.endsAt)
      beeps.push(h.endsAt)
      if (step.type === 'finish') break
      h = { ...h, ...step.holdTimer }
    }
    expect(beeps).toEqual(holdBeepTimes(T0, 30, { isPerSide: true, delaySeconds: 8 }))
  })
})

// Sets ticked from the lock-screen card arrive as a bare count; this folds
// them in, in the order the card would have walked them.
describe('applyNativeCompletions', () => {
  const done = (result) => result.exercises.map((e) => e.sets.map((s) => (s.completed ? 'x' : '.')).join(''))

  it('ticks a lone exercise in order, filling blank reps from the target', () => {
    const ex = [exercise('Squat', 120, '5', [set(100, '', false), set(100, '', false), set(100, '', false)])]
    const result = applyNativeCompletions(ex, 2)
    expect(result.applied).toBe(2)
    expect(done(result)).toEqual(['xx.'])
    expect(result.exercises[0].sets[0].reps).toBe('5')
    expect(ex[0].sets[0].completed).toBe(false) // input untouched
  })

  it('stamps each set with its press time, not the time the app woke', () => {
    const ex = [exercise('Squat', 120, '5', [set(100, '', false), set(100, '', false)])]
    const t1 = Date.UTC(2026, 10, 6, 1, 0, 0)
    const t2 = Date.UTC(2026, 10, 6, 1, 3, 0)
    const sets = applyNativeCompletions(ex, 2, [t1, t2]).exercises[0].sets
    expect(sets.map((s) => s.completedAt)).toEqual([new Date(t1).toISOString(), new Date(t2).toISOString()])
  })

  it('gives the newest presses the times when fewer times than presses were banked', () => {
    const ex = [exercise('Squat', 120, '5', [set(100, '', false), set(100, '', false)])]
    const t2 = Date.UTC(2026, 10, 6, 1, 3, 0)
    const sets = applyNativeCompletions(ex, 2, [t2]).exercises[0].sets
    expect(sets.map((s) => s.completedAt)).toEqual([null, new Date(t2).toISOString()])
  })

  it('rotates through a superset rather than finishing one member first', () => {
    const ex = [
      { ...exercise('A', 60, '8', [set(20, 8), set(20, 8)]), supersetWithNext: true },
      { ...exercise('B', 60, '8', [set(20, 8), set(20, 8)]), supersetWithNext: false },
    ]
    expect(done(applyNativeCompletions(ex, 3))).toEqual(['xx', 'x.'])
  })

  // 5+3+3: once the two short members are done, the long one's last sets are
  // the only work left and are ticked back to back.
  it('handles an uneven superset', () => {
    const five = Array.from({ length: 5 }, () => set(20, 8))
    const three = () => Array.from({ length: 3 }, () => set(20, 8))
    const ex = [
      { ...exercise('Long', 60, '8', five), supersetWithNext: true },
      { ...exercise('Mid', 60, '8', three()), supersetWithNext: true },
      { ...exercise('End', 60, '8', three()), supersetWithNext: false },
    ]
    expect(done(applyNativeCompletions(ex, 11))).toEqual(['xxxxx', 'xxx', 'xxx'])
    expect(done(applyNativeCompletions(ex, 10))).toEqual(['xxxx.', 'xxx', 'xxx'])
  })

  it('moves on to the next exercise once a group is finished', () => {
    const ex = [
      exercise('A', 60, '8', [set(20, 8, true)]),
      exercise('B', 60, '10', [set(30, 10), set(30, 10)]),
    ]
    expect(done(applyNativeCompletions(ex, 1))).toEqual(['x', 'x.'])
  })

  it('stops rather than saving a set with no reps at all', () => {
    const ex = [exercise('A', 60, null, [set(20, ''), set(20, '')])]
    expect(applyNativeCompletions(ex, 1)).toBeNull()
  })
})

describe('refreshedRestSlot', () => {
  const rest = {
    exerciseName: 'Bench', nextSetNumber: 2, totalSets: 4, warmupSets: 0, targetReps: '8',
    targetWeightKg: 80, enteredReps: '8', endAt: 5000, totalSeconds: 120, restSeconds: 120, cardRestSeconds: 90,
  }

  it('is null when the set still matches what the rest was scheduled with', () => {
    expect(refreshedRestSlot(rest, { ...rest })).toBeNull()
  })

  it('picks up an edited weight or typed reps', () => {
    expect(refreshedRestSlot(rest, { ...rest, targetWeightKg: 82.5 }).targetWeightKg).toBe(82.5)
    expect(refreshedRestSlot(rest, { ...rest, enteredReps: '6' }).enteredReps).toBe('6')
  })

  it('follows a type change that moves the set and the warm-up count, leaving the timing alone', () => {
    const upcoming = { ...rest, nextSetNumber: 1, warmupSets: 1, targetWeightKg: 50, restSeconds: 60, endAt: 9 }
    const out = refreshedRestSlot(rest, upcoming)
    expect(out).toMatchObject({ nextSetNumber: 1, warmupSets: 1, totalSets: 4, targetWeightKg: 50 })
    expect(out).toMatchObject({ endAt: 5000, totalSeconds: 120, restSeconds: 120, cardRestSeconds: 90 })
  })

  it('follows a moved set number or warm-up count even when weight and reps are unchanged', () => {
    expect(refreshedRestSlot(rest, { ...rest, nextSetNumber: 3 }).nextSetNumber).toBe(3)
    expect(refreshedRestSlot(rest, { ...rest, warmupSets: 1 }).warmupSets).toBe(1)
    expect(refreshedRestSlot(rest, { ...rest, totalSets: 5 }).totalSets).toBe(5)
  })

  it('follows a changed hold duration', () => {
    const held = { ...rest, holdLabel: '30s' }
    expect(refreshedRestSlot(held, { ...held, holdLabel: '45s' }).holdLabel).toBe('45s')
  })

  it('ignores a different exercise: that is another rest, not an edit', () => {
    expect(refreshedRestSlot(rest, { ...rest, exerciseName: 'Row', targetWeightKg: 50 })).toBeNull()
  })

  it('is null with nothing to compare', () => {
    expect(refreshedRestSlot(null, rest)).toBeNull()
    expect(refreshedRestSlot(rest, null)).toBeNull()
  })

  it('heals a rest armed before a Warmup was moved above the ticked sets', () => {
    const wu = (done, w) => ({ ...set(w, 5, done), type: 'Warmup' })
    const ex = exercise('Squat', 90, '5', [set(100, 5, true), set(100, 5, true), set(105, 5), set(110, 5)])
    const armed = restDescriptorAfterSet([ex], 0, 1)
    const moved = { ...ex, sets: [wu(false, 50), ex.sets[0], ex.sets[1], ex.sets[2]] }
    const out = refreshedRestSlot(armed, nextSetDescriptor([moved]))
    expect(out).toMatchObject({ nextSetNumber: 1, warmupSets: 1, targetWeightKg: '50' })
  })
})

describe('watchSlotStale', () => {
  const shown = { exerciseName: 'Bench', nextSetNumber: 2, totalSets: 4, targetReps: '8', targetWeightKg: 80, enteredReps: '8' }

  it('is false when the workout still points at the slot the watch was given', () => {
    expect(watchSlotStale(shown, { ...shown })).toBe(false)
  })

  it('is true when the weight or typed reps change', () => {
    expect(watchSlotStale(shown, { ...shown, targetWeightKg: 82.5 })).toBe(true)
    expect(watchSlotStale(shown, { ...shown, enteredReps: '6' })).toBe(true)
  })

  it('is true when the next set moves, as after an un-tick or a set added or deleted', () => {
    expect(watchSlotStale(shown, { ...shown, nextSetNumber: 1 })).toBe(true)
    expect(watchSlotStale(shown, { ...shown, exerciseName: 'Row' })).toBe(true)
    expect(watchSlotStale(shown, { ...shown, totalSets: 5 })).toBe(true)
    expect(watchSlotStale(shown, { ...shown, holdLabel: '30s' })).toBe(true)
  })

  it('is false before the watch has been told anything, or with no upcoming set', () => {
    expect(watchSlotStale(null, shown)).toBe(false)
    expect(watchSlotStale(shown, null)).toBe(false)
  })
})

describe('warmupSets on descriptors', () => {
  // 2 warmups + 2 working sets: overall numbers run 1-4, warmups first.
  function squat() {
    const warm = (kg, done) => ({ ...set(kg, 5, done), type: 'Warmup' })
    return [exercise('Back Squat', 150, '5', [warm(40, true), warm(60, false), set(100, 5, false), set(100, 5, false)])]
  }

  it('reports the warmup count so surfaces can show W1/2 then 1/2', () => {
    expect(nextSetDescriptor(squat())).toMatchObject({ nextSetNumber: 2, totalSets: 4, warmupSets: 2 })
  })

  it('carries it across a warmup-to-working rollover', () => {
    const ex = squat()
    ex[0].sets[1].completed = true // tick the last warmup; first working set is next
    expect(restDescriptorAfterSet(ex, 0, 1)).toMatchObject({ nextSetNumber: 3, totalSets: 4, warmupSets: 2 })
  })
})

describe('unusedPreviousSet', () => {
  const prev = [
    { setOrder: 0, setType: 'Normal', weightKg: 50, reps: 8 },
    { setOrder: 1, setType: 'Normal', weightKg: 55, reps: 6 },
    { setOrder: 2, setType: 'Normal', weightKg: 60, reps: 5 },
    { setOrder: 3, setType: 'Warmup', weightKg: 20, reps: 10 },
  ]

  it('returns the deleted middle set, not a duplicate of the last', () => {
    const rows = [{ previous: prev[0] }, { previous: prev[2] }]
    expect(unusedPreviousSet(prev, rows)).toBe(prev[1])
  })

  it('returns null when every working set is already on screen', () => {
    const rows = [{ previous: prev[0] }, { previous: prev[1] }, { previous: prev[2] }]
    expect(unusedPreviousSet(prev, rows)).toBeNull()
  })

  it('ignores warm-ups and tolerates missing history', () => {
    expect(unusedPreviousSet([prev[3]], [])).toBeNull()
    expect(unusedPreviousSet(undefined, [])).toBeNull()
  })

  it('treats a row with no previous as using nothing', () => {
    expect(unusedPreviousSet(prev, [{ previous: null }])).toBe(prev[0])
  })
})

describe('pointer-tap click dedupe', () => {
  it('drops the click that follows a pointer-handled tap, once', () => {
    const pending = {}
    noteTapHandledByPointer(pending, '0-3', 1000)
    expect(consumeClickAfterPointerTap(pending, '0-3', 1010)).toBe(true)
    expect(consumeClickAfterPointerTap(pending, '0-3', 1020)).toBe(false)
  })

  it('still drops the earlier set click when it arrives after set 2 was pointer-handled', () => {
    const pending = {}
    noteTapHandledByPointer(pending, '0-3', 1000)
    noteTapHandledByPointer(pending, '0-2', 1150)
    // iOS delivers the clicks late and out of order relative to the pointer-ups.
    expect(consumeClickAfterPointerTap(pending, '0-3', 1155)).toBe(true)
    expect(consumeClickAfterPointerTap(pending, '0-2', 1160)).toBe(true)
    expect(consumeClickAfterPointerTap(pending, '0-3', 1165)).toBe(false)
  })

  it('counts two quick taps on one button and drops both of their clicks', () => {
    const pending = {}
    noteTapHandledByPointer(pending, '0-1', 1000)
    noteTapHandledByPointer(pending, '0-1', 1200)
    expect(consumeClickAfterPointerTap(pending, '0-1', 1210)).toBe(true)
    expect(consumeClickAfterPointerTap(pending, '0-1', 1220)).toBe(true)
    expect(consumeClickAfterPointerTap(pending, '0-1', 1230)).toBe(false)
  })

  it('lets a click through when no pointer tap preceded it, or the window has passed', () => {
    const pending = {}
    expect(consumeClickAfterPointerTap(pending, '0-1', 1000)).toBe(false)
    noteTapHandledByPointer(pending, '0-1', 1000)
    expect(consumeClickAfterPointerTap(pending, '0-1', 1000 + CLICK_DEDUPE_MS)).toBe(false)
  })
})

describe('manual set reordering', () => {
  const row = (order, o = {}) => ({
    setOrder: order,
    previous: { setOrder: order, weightKg: 50 + order, reps: 8 },
    weightKg: String(50 + order),
    reps: '8',
    weightIsUserEntered: false,
    repsIsUserEntered: false,
    completed: false,
    type: 'Normal',
    ...o,
  })

  it('swaps typed values and leaves Previous and slot numbers where they are', () => {
    const sets = [row(0, { weightKg: '100', weightIsUserEntered: true }), row(1, { weightKg: '90', weightIsUserEntered: true })]
    const out = moveSetRow(sets, 0, 1)
    expect(out.map((s) => s.weightKg)).toEqual(['90', '100'])
    expect(out.map((s) => s.previous.setOrder)).toEqual([0, 1])
    expect(out.map((s) => s.setOrder)).toEqual([0, 1])
  })

  it('reverts the slot a typed value leaves to its own grey default', () => {
    const sets = [row(0, { weightKg: '100', weightIsUserEntered: true }), row(1)]
    const out = moveSetRow(sets, 0, 1)
    expect(out[0]).toMatchObject({ weightKg: '50', weightIsUserEntered: false })
    expect(out[1]).toMatchObject({ weightKg: '100', weightIsUserEntered: true })
  })

  it('moves typed reps independently of weight', () => {
    const sets = [row(0, { reps: '12', repsIsUserEntered: true }), row(1)]
    const out = moveSetRow(sets, 0, 1)
    expect(out[0]).toMatchObject({ reps: '8', repsIsUserEntered: false })
    expect(out[1]).toMatchObject({ reps: '12', repsIsUserEntered: true })
  })

  it('carries a changed set type with the row', () => {
    const sets = [row(0, { type: 'Failure' }), row(1)]
    const out = moveSetRow(sets, 0, 1)
    expect(out.map((s) => s.type)).toEqual(['Normal', 'Failure'])
  })

  it('does nothing when neither row has anything of the athlete in it', () => {
    const sets = [row(0), row(1)]
    expect(canMoveSetRow(sets, 0, 1)).toBe(false)
    expect(moveSetRow(sets, 0, 1)).toBe(sets)
  })

  it('will not move past the ends, a ticked row, or the warm-up boundary', () => {
    const typed = { weightIsUserEntered: true }
    const sets = [
      row(0, { type: 'Warmup', ...typed }),
      row(1, { completed: true, ...typed }),
      row(2, typed),
      row(3, typed),
    ]
    expect(canMoveSetRow(sets, 0, -1)).toBe(false)
    expect(canMoveSetRow(sets, 0, 1)).toBe(false) // warm-up into working
    expect(canMoveSetRow(sets, 2, -1)).toBe(false) // past a ticked row
    expect(canMoveSetRow(sets, 2, 1)).toBe(true)
    expect(canMoveSetRow(sets, 3, 1)).toBe(false)
  })
})

describe('insertIndexForPrevious', () => {
  const r = (o, prev) => ({ type: 'Normal', previous: prev == null ? null : { setOrder: prev }, setOrder: o })

  it('puts a re-added set back in its original slot', () => {
    const sets = [r(0, 0), r(1, 2), r(2, 3)]
    expect(insertIndexForPrevious(sets, { setOrder: 1 })).toBe(1)
  })

  it('goes before rows with no Previous and after warm-ups', () => {
    const sets = [{ ...r(0, null), type: 'Warmup' }, r(1, 1), r(2, null)]
    expect(insertIndexForPrevious(sets, { setOrder: 2 })).toBe(2)
  })

  it('appends when it has no earlier slot to return to', () => {
    expect(insertIndexForPrevious([r(0, 0)], null)).toBe(1)
    expect(insertIndexForPrevious([r(0, 0), r(1, 1)], { setOrder: 5 })).toBe(2)
  })
})

describe('upcomingDescriptors', () => {
  // The lock-screen button steps through this list on a tick that starts no rest.
  function gymOne() {
    return [
      { ...exercise('Pull-Ups', 60, '3', [set(0, 3), set(0, 3)]), supersetWithNext: true },
      { ...exercise('Calf Raise', 60, '12', [set(20, 12), set(20, 12)]), supersetWithNext: true },
      { ...exercise('Copenhagen', 60, '20', [set(0, 20), set(0, 20)]), supersetWithNext: false },
    ]
  }

  const names = (list) => list.map((d) => d.workoutDone ? 'DONE' : `${d.exerciseName} ${d.nextSetNumber}`)

  it('walks the superset rotation, not one exercise\'s sets', () => {
    expect(names(upcomingDescriptors(gymOne()))).toEqual([
      'Calf Raise 1', 'Copenhagen 1', 'Pull-Ups 2', 'Calf Raise 2', 'Copenhagen 2', 'DONE',
    ])
  })

  it('starts after the card\'s own slot, wherever the workout has got to', () => {
    const ex = gymOne()
    ex[0].sets[0].completed = true // the card now points at Calf Raise 1
    expect(names(upcomingDescriptors(ex)).slice(0, 2)).toEqual(['Copenhagen 1', 'Pull-Ups 2'])
  })

  it('flags which slots start a rest, so the button makes the checkbox\'s call', () => {
    const rested = upcomingDescriptors(gymOne()).filter((d) => !d.workoutDone).map((d) => d.isLastInSuperset)
    // Calf Raise, then Copenhagen (the group's last), then round two.
    expect(rested).toEqual([false, true, false, false, true])
  })

  it('carries what the watch shows: weight and reps for the slot', () => {
    const [calf] = upcomingDescriptors(gymOne())
    expect(calf).toMatchObject({ exerciseName: 'Calf Raise', targetWeightKg: '20', enteredReps: '12', totalSets: 2 })
  })

  it('covers the whole workout by default, so watch ticks never run off the list', () => {
    const long = [exercise('Bench Press', 90, '5', Array.from({ length: 12 }, () => set(60, 5)))]
    const list = upcomingDescriptors(long)
    expect(list).toHaveLength(12)
    expect(list.at(-1)).toEqual({ workoutDone: true })
  })

  it('stops at count without a done marker when the workout is longer', () => {
    const list = upcomingDescriptors(gymOne(), 3)
    expect(list).toHaveLength(3)
    expect(list.some((d) => d.workoutDone)).toBe(false)
  })

  it('is empty when nothing is left to tick, and tolerates no exercises', () => {
    const done = gymOne().map((e) => ({ ...e, sets: e.sets.map((x) => ({ ...x, completed: true })) }))
    expect(upcomingDescriptors(done)).toEqual([])
    expect(upcomingDescriptors(null)).toEqual([])
  })
})

describe('removed warm-ups', () => {
  const w = (o) => ({ type: 'Warmup', setOrder: o, previous: { setOrder: o } })
  const n = (o) => ({ type: 'Normal', setOrder: o, previous: { setOrder: o } })

  it('remembers a deleted warm-up by its slot in the warm-up block, with its Previous', () => {
    const sets = [w(0), w(1), w(2), n(3)]
    expect(rememberRemovedWarmup([], sets, 1)).toEqual([{ at: 1, previous: { setOrder: 1 } }])
    expect(rememberRemovedWarmup(undefined, sets, 0)).toEqual([{ at: 0, previous: { setOrder: 0 } }])
  })

  it('leaves the list alone when a working set is deleted', () => {
    const removed = [{ at: 0, previous: null }]
    expect(rememberRemovedWarmup(removed, [w(0), n(1)], 1)).toBe(removed)
  })

  it('gives back the earliest slot first and drops it from the list', () => {
    const removed = [{ at: 2, previous: null }, { at: 0, previous: null }]
    const taken = takeRemovedWarmup(removed)
    expect(taken.slot.at).toBe(0)
    expect(taken.rest).toEqual([{ at: 2, previous: null }])
    expect(takeRemovedWarmup([])).toBeNull()
    expect(takeRemovedWarmup(undefined)).toBeNull()
  })

  it('puts a restored warm-up in its slot, never past the end of the warm-up block', () => {
    const sets = [w(0), w(1), n(2)]
    expect(warmupInsertIndex(sets, { at: 1 })).toBe(1)
    expect(warmupInsertIndex(sets, { at: 0 })).toBe(0)
    // Another warm-up was deleted too, so the block is shorter than the old slot.
    expect(warmupInsertIndex(sets, { at: 4 })).toBe(2)
    expect(warmupInsertIndex([n(0)], { at: 1 })).toBe(0)
  })
})

describe('warm-ups inside a superset', () => {
  const w = (done = false) => ({ ...set(20, 8, done), type: 'Warmup' })
  const n = (done = false) => ({ ...set(30, 8, done), type: 'Normal' })
  // Gym A's incline press (two warm-ups, four working) paired with pull-ups (four working).
  function pair() {
    return [
      { ...exercise('Incline DB Press', 120, '8', [w(), w(), n(), n(), n(), n()]), supersetWithNext: true, supersetRestSeconds: 90 },
      { ...exercise('Pull-up', 90, '3', [n(), n(), n(), n()]), supersetWithNext: false },
    ]
  }

  it('ticking a warm-up does not suppress the rest', () => {
    const ex = pair()
    ex[0].sets[0].completed = true
    expect(suppressesRest(ex, 0, 0)).toBe(false)
    ex[0].sets[1].completed = true
    expect(suppressesRest(ex, 0, 1)).toBe(false)
  })

  it('stays on the same exercise until its warm-ups are done, resting on its own rest', () => {
    const ex = pair()
    ex[0].sets[0].completed = true
    expect(nextIncompleteInGroup(ex, 0, 1, 0)).toEqual({ i: 0, j: 1 })
    const d = restDescriptorAfterSet(ex, 0, 0)
    expect(d.exerciseName).toBe('Incline DB Press')
    expect(d.nextSetNumber).toBe(2)
    expect(d.restSeconds).toBe(120)
  })

  it('stays for the first working set after the last warm-up, with no rest following it', () => {
    const ex = pair()
    ex[0].sets[0].completed = true
    ex[0].sets[1].completed = true
    expect(nextIncompleteInGroup(ex, 0, 1, 0)).toEqual({ i: 0, j: 2 })
    expect(restDescriptorAfterSet(ex, 0, 1)).toMatchObject({
      exerciseName: 'Incline DB Press', nextSetNumber: 3, restSeconds: 120, isLastInSuperset: false,
    })
  })

  it('moves to a partner that still has warm-ups of its own', () => {
    const ex = pair()
    ex[1].sets.unshift(w())
    ex[0].sets[0].completed = true
    ex[0].sets[1].completed = true
    expect(nextIncompleteInGroup(ex, 0, 1, 0)).toEqual({ i: 1, j: 0 })
  })

  it('pairs working sets by working-set number, not row index', () => {
    const ex = pair()
    ex[0].sets[0].completed = true
    ex[0].sets[1].completed = true
    ex[0].sets[2].completed = true // working set 1; row index 2
    expect(suppressesRest(ex, 0, 2)).toBe(true) // pull-up working set 1 still owed
    expect(nextIncompleteInGroup(ex, 0, 1, 0)).toEqual({ i: 1, j: 0 })
    ex[1].sets[0].completed = true
    expect(suppressesRest(ex, 1, 0)).toBe(false) // closes round 1: group rest applies
    expect(restDescriptorAfterSet(ex, 1, 0).restSeconds).toBe(90)
  })

  it('a working set is judged against the partner\'s set of the same round, not the same row', () => {
    const ex = pair()
    ex[1].sets[0].completed = true
    ex[1].sets[1].completed = true
    for (let i = 0; i < 4; i++) ex[0].sets[i].completed = true // warm-ups + working 1, 2
    // Press working set 2 sits at row 3; pull-up has already done its round 2 (row 1),
    // though its row 3 is still open.
    expect(suppressesRest(ex, 0, 3)).toBe(false)
  })

  it('rounds the partner has no working set for rest normally', () => {
    const ex = pair()
    ex[1].sets.splice(2) // pull-up down to two working sets
    for (let i = 0; i < 4; i++) ex[0].sets[i].completed = true
    expect(suppressesRest(ex, 0, 4)).toBe(false) // press working set 3, nothing owed
  })

  it('the ambient card points at the warm-up first, then rotates by working sets', () => {
    const ex = pair()
    expect(nextSetDescriptor(ex).nextSetNumber).toBe(1)
    ex[0].sets[0].completed = true
    const d = nextSetDescriptor(ex)
    expect(d.exerciseName).toBe('Incline DB Press')
    expect(d.nextSetNumber).toBe(2)
    ex[0].sets[1].completed = true
    expect(nextSetDescriptor(ex).nextSetNumber).toBe(3)
    ex[0].sets[2].completed = true
    expect(nextSetDescriptor(ex).exerciseName).toBe('Pull-up')
  })
})

// The watch offers its breather button only where the set it is showing says so,
// so every way of describing "the set the watch will see next" has to carry the
// flag: the ambient slot, the rest after a tick, a superset partner, what the
// card steps to, and the card's queue.
describe('canBreather on descriptors', () => {
  const split = () => exercise('Bulgarian Split Squat', 90, '8/leg', [set(20, 8, true), set(20, 8, false)])
  const press = () => exercise('Incline DB Press', 90, '8', [set(30, 8, false), set(30, 8, false)])

  it('is set from the exercise the descriptor points at', () => {
    expect(nextSetDescriptor([split()]).canBreather).toBe(true)
    expect(nextSetDescriptor([press()]).canBreather).toBe(false)
  })

  it('follows the exercise the rest rolls over to', () => {
    const ex = [exercise('Pull-up', 90, '5', [set(0, 5, true)]), split()]
    expect(restDescriptorAfterSet(ex, 0, 0).canBreather).toBe(true)
  })

  it('stays on the same exercise\'s flag for its next set', () => {
    expect(restDescriptorAfterSet([split()], 0, 0).canBreather).toBe(true)
    expect(restDescriptorAfterSet([press()], 0, 0).canBreather).toBe(false)
  })

  it('follows the partner in a superset', () => {
    const a = { ...press(), supersetWithNext: true }
    const b = { ...split(), sets: [set(20, 8, false), set(20, 8, false)] }
    expect(restDescriptorAfterSet([a, b], 0, 0).canBreather).toBe(true)
  })

  it('is carried by what the card steps to', () => {
    const ex = [exercise('Pull-up', 90, '5', [set(0, 5, false)]), split()]
    expect(nextSetDescriptor(ex).following.canBreather).toBe(true)
    expect(upcomingDescriptors(ex)[0].canBreather).toBe(true)
  })
})

describe('autofillHint', () => {
  const grey = { weightKg: '60', weightIsUserEntered: false, completed: false }
  it('shows while an auto-filled weight is still to be ticked', () => {
    expect(autofillHint([{ ...grey, completed: true }, grey])).toBe('shown')
  })
  it('keeps its line when the last auto-filled set is ticked, so no row moves', () => {
    expect(autofillHint([{ ...grey, completed: true }, { ...grey, completed: true }])).toBe('spent')
  })
  it('takes no line when every weight was typed or left empty', () => {
    expect(autofillHint([{ ...grey, weightIsUserEntered: true }, { ...grey, weightKg: '' }])).toBe(null)
  })
})

describe('showsBreather', () => {
  const ex = (exerciseName, targetReps, extra = {}) => ({ exerciseName, targetReps, ...extra })
  it('is on for per-side work', () => {
    expect(showsBreather(ex('Bulgarian Split Squat (Barbell)', '8/leg'))).toBe(true)
    expect(showsBreather(ex('Lateral Lunge', '8/side'))).toBe(true)
    expect(showsBreather(ex('Pallof Press', '12/side'))).toBe(true)
    expect(showsBreather(ex('Single Leg RDL (DB)', '8/leg'))).toBe(true)
    expect(showsBreather(ex('Single Leg Hamstring Curl', '8-10/leg'))).toBe(true)
    expect(showsBreather(ex('Single Leg Standing Calf Raise', '12'))).toBe(true)
    expect(showsBreather(ex('Something', '10', { isPerSide: true }))).toBe(true)
  })
  it('is off for bilateral and timed exercises', () => {
    expect(showsBreather(ex('Incline DB Press', '8'))).toBe(false)
    expect(showsBreather(ex('Pull-up', '3'))).toBe(false)
    expect(showsBreather(ex('Trap Bar Deadlift', '4'))).toBe(false)
    expect(showsBreather(ex('Seated Calf Raise', '15'))).toBe(false)
    expect(showsBreather(ex('Copenhagen Plank', '20 secs/side', { isTimeBased: true, isPerSide: true }))).toBe(false)
  })
})

it.each([
  ['nothing unfinished', '2', null, null],
  ['the unfinished one', '2', { templateId: 2 }, null],
  ['another template', '2', { templateId: 1 }, '/workout/1'],
  ['an empty workout over a template', undefined, { templateId: 1 }, '/workout/1'],
  ['a template over an empty workout', '2', { templateId: 'custom' }, '/workout/custom'],
  ['the unfinished empty workout', undefined, { templateId: 'custom' }, null],
])('opening a workout with %s', (_, opening, saved, expected) => {
  expect(unfinishedElsewhere(opening, saved)).toBe(expected)
})
