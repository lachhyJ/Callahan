import { describe, expect, it } from 'vitest'
import {
  currentPresses, editRows, isEmpty, lapsFor, nearestPress, pointCount, speedBins, verdictsWithoutEdit, withAdded, withoutEdit, withRemoved,
} from './pressEditing'

const none = { add: [], remove: [] }

describe('lapsFor', () => {
  it('alternates rest and point, and calls a press under 20 s a short press', () => {
    const laps = lapsFor([0, 100, 160, 261, 262], 400)
    expect(laps.map((l) => l.kind)).toEqual(['rest', 'point', 'rest', 'short', 'rest'])
    expect(pointCount(laps)).toBe(1)
  })

  it('treats half time as neither, and a rest follows it', () => {
    const laps = lapsFor([0, 100, 150, 500, 560], 700, [151])
    expect(laps.map((l) => l.kind)).toEqual(['rest', 'point', 'half', 'rest', 'point'])
  })

  it('ignores presses after the block ends', () => {
    expect(lapsFor([0, 100, 900], 400).map((l) => l.kind)).toEqual(['rest', 'point'])
  })
})

describe('edits', () => {
  const recorded = [0, 100, 160, 261, 262]

  it('applies adds and drops like the server', () => {
    expect(currentPresses(recorded, { add: [199], remove: [262] })).toEqual([0, 100, 160, 199, 261])
  })

  it('adds a press, and putting one back where one was dropped restores it', () => {
    const added = withAdded(none, recorded, 199)
    expect(added).toEqual({ add: [199], remove: [] })
    const dropped = withRemoved(none, recorded, 262)
    expect(dropped).toEqual({ add: [], remove: [262] })
    expect(withAdded(dropped, recorded, 261)).toEqual(none) // within 2 s of the dropped press
  })

  it('does not add a second press on top of one that is there', () => {
    expect(withAdded(none, recorded, 101)).toBe(none)
  })

  it('removing an added press takes it back; a recorded one is dropped; nothing near is null', () => {
    const edits = { add: [199], remove: [] }
    expect(withRemoved(edits, recorded, 200)).toEqual(none)
    expect(withRemoved(edits, recorded, 163)).toEqual({ add: [199], remove: [160] })
    expect(withRemoved(none, recorded, 330)).toBeNull()
  })

  it('finds the press a drag is aiming at, within a reach that grows on a small screen', () => {
    expect(nearestPress(none, recorded, 150)).toBe(160)
    expect(nearestPress(none, recorded, 130)).toBeNull()
    expect(nearestPress(none, recorded, 140, 40)).toBe(160)
    // A dropped press is no longer there to aim at; an added one is.
    expect(nearestPress({ add: [199], remove: [160] }, recorded, 165, 12)).toBeNull()
    expect(nearestPress({ add: [199], remove: [] }, recorded, 195)).toBe(199)
  })

  it('lists edits in time order and undoes one of them by name', () => {
    const edits = { add: [2765, 2290], remove: [2343] }
    const rows = editRows(edits)
    expect(rows).toEqual([
      { sec: 2290, type: 'add' }, { sec: 2343, type: 'remove' }, { sec: 2765, type: 'add' },
    ])
    expect(withoutEdit(edits, rows[1])).toEqual({ add: [2765, 2290], remove: [] })
    expect(withoutEdit(edits, rows[0]).add).toEqual([2765])
    expect(isEmpty(none)).toBe(true)
    expect(isEmpty(edits)).toBe(false)
  })

  it('undoing a row takes back the accepted suggestion that made it, and no other verdict', () => {
    const add = { key: 'add:100', type: 'add', sec: 100, from: null, verdict: 'accepted' }
    const drop = { key: 'drop:200', type: 'drop', sec: 200, from: null, verdict: 'accepted' }
    const move = { key: 'move:340', type: 'move', sec: 300, from: 340, verdict: 'accepted' }
    const dismissed = { key: 'add:500', type: 'add', sec: 500, from: null, verdict: 'dismissed' }
    const all = [add, drop, move, dismissed]
    expect(verdictsWithoutEdit(all, { type: 'add', sec: 100 })).toEqual([drop, move, dismissed])
    expect(verdictsWithoutEdit(all, { type: 'remove', sec: 200 })).toEqual([add, move, dismissed])
    // Either half of a move.
    expect(verdictsWithoutEdit(all, { type: 'add', sec: 300 })).toEqual([add, drop, dismissed])
    expect(verdictsWithoutEdit(all, { type: 'remove', sec: 340 })).toEqual([add, drop, dismissed])
    // Hand-made edits: nowhere near, the other kind at the same second, on a dismissed one.
    for (const row of [{ type: 'add', sec: 101 }, { type: 'remove', sec: 100 }, { type: 'add', sec: 200 }, { type: 'add', sec: 340 }, { type: 'remove', sec: 300 }, { type: 'add', sec: 500 }]) {
      expect(verdictsWithoutEdit(all, row)).toBe(all)
    }
  })

  it('a missed press after half time turns the laps the right way round again', () => {
    const rec = [0, 100, 150, 400, 500, 560]
    const before = lapsFor(rec, 700, [150]).map((l) => l.kind)
    expect(before).toEqual(['rest', 'point', 'half', 'rest', 'point', 'rest'])
    const after = lapsFor(currentPresses(rec, { add: [430], remove: [] }), 700, [150]).map((l) => l.kind)
    expect(after).toEqual(['rest', 'point', 'half', 'rest', 'point', 'rest', 'point'])
  })
})

describe('speedBins', () => {
  it('keeps the highest speed in each step, on the activity clock', () => {
    // Track starts 3 s after the activity: a sample at track 13 is activity 10.
    const bins = speedBins([13, 14, 15, 99], [2, 5, 1, 9], 10, 16, 3, 2)
    expect(bins).toEqual([5, 1, 0])
  })
})
