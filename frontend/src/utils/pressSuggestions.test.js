import { describe, expect, it } from 'vitest'
import { bursts, scoreSuggestions, suggestPresses } from './pressSuggestions'

// 2 s bins from 0 to `end`, standing still except for the runs given as
// [from, to, mps] in seconds (even ones, so they land on whole bins).
function track(end, runs) {
  const bins = new Array(end / 2).fill(0)
  for (const [from, to, mps] of runs) for (let s = from; s < to; s += 2) bins[s / 2] = mps
  return bins
}
const suggest = (presses, bins, extra = {}) => suggestPresses({ presses, blockEnd: 1000, bins, binSec: 2, start: 0, ...extra })

describe('bursts', () => {
  it('needs some hard running, and joins runs that are close together', () => {
    const bins = track(400, [[100, 110, 4], [200, 210, 6], [230, 240, 6], [350, 360, 6]])
    expect(bursts(bins, 2, 0)).toEqual([{ on: 200, off: 240 }, { on: 350, off: 360 }])
  })

  it('treats running up to a minute apart as one point, and more than that as two', () => {
    // 60 s between the first two runs (a long point with a walk in it), 100 s to the third.
    const bins = track(600, [[100, 110, 6], [170, 180, 6], [280, 290, 6]])
    expect(bursts(bins, 2, 0)).toEqual([{ on: 100, off: 180 }, { on: 280, off: 290 }])
  })
})

describe('suggestPresses', () => {
  // rest 0-200, point 200-300, rest 300-500, point 500-600, rest to the end.
  const clean = [0, 200, 300, 500, 600]
  const cleanTrack = track(1000, [[204, 214, 6], [504, 514, 6]])

  it('says nothing when the presses already fit the running', () => {
    expect(suggest(clean, cleanTrack)).toEqual([])
  })

  it('drops the later of two presses a few seconds apart', () => {
    expect(suggest([0, 200, 203, 300, 500, 600], cleanTrack)).toEqual([
      { key: 'drop:203', type: 'drop', sec: 203, why: 'doubled' },
    ])
  })

  it('leaves the pair of presses that opens the game and the one after half time alone', () => {
    expect(suggest([0, 3, 200, 300, 500, 600], cleanTrack)).toEqual([])
    expect(suggest([0, 200, 300, 500, 503, 700], track(1000, [[204, 214, 6]]), { half: [300] }).map((g) => g.key)).toEqual([])
  })

  it('adds a press before running that starts in the middle of a rest', () => {
    const got = suggest(clean, track(1000, [[204, 214, 6], [504, 514, 6], [380, 394, 6]]))
    expect(got).toEqual([{ key: 'add:370', type: 'add', sec: 370, why: 'missing' }])
  })

  it('moves a press that ends a rest when the running started before it and carries on', () => {
    // The press at 200 was made 25 s into the run.
    const got = suggest(clean, track(1000, [[176, 240, 6], [504, 514, 6]]))
    expect(got).toEqual([{ key: 'move:200', type: 'move', sec: 166, from: 200, why: 'late' }])
  })

  it('adds rather than moves when the running is over before the press that ends the rest', () => {
    const got = suggest(clean, track(1000, [[170, 198, 6], [504, 514, 6]]))
    expect(got).toEqual([{ key: 'add:160', type: 'add', sec: 160, why: 'missing' }])
  })

  it('adds a closing press when the running stops and the next press is far off', () => {
    const got = suggest([0, 700], track(1000, [[300, 320, 6]]))
    expect(got.map((g) => [g.why, g.sec])).toEqual([['missing', 290], ['end', 324]])
  })

  it('does not guess about running soon after a rest began', () => {
    expect(suggest(clean, track(1000, [[204, 214, 6], [504, 514, 6], [310, 320, 6]]))).toEqual([])
  })

  it('does guess once the running starts a little over 20 s into the rest', () => {
    // Seen in a game where the press ending the rest was missing: running began 24 s after the last press.
    expect(suggest(clean, track(1000, [[204, 214, 6], [504, 514, 6], [324, 334, 6]])).map((g) => g.key)).toEqual(['add:314'])
  })

  it('does not add a press inside one point because the player walked and then ran again', () => {
    // Running at 310 and again at 376 (56 s on) is the one point that opens just after 300,
    // not a second point with a press missing before it.
    expect(suggest(clean, track(1000, [[204, 214, 6], [310, 320, 6], [376, 386, 6], [504, 514, 6]]))).toEqual([])
  })
})

describe('scoreSuggestions', () => {
  const edits = { add: [100, 400], remove: [250] }
  it('counts an edit as found when a suggestion of that kind is close', () => {
    const got = scoreSuggestions([{ type: 'add', sec: 110 }, { type: 'move', sec: 395, from: 255 }, { type: 'add', sec: 900 }], edits)
    expect(got.found).toBe(3)
    expect(got.total).toBe(3)
    expect(got.extra).toEqual([{ type: 'add', sec: 900 }])
  })

  it('lists what it missed', () => {
    const got = scoreSuggestions([{ type: 'drop', sec: 600 }], edits)
    expect(got.found).toBe(0)
    expect(got.missed).toEqual({ add: [100, 400], remove: [250] })
  })
})
