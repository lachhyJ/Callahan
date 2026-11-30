import { describe, expect, it } from 'vitest'
import { activityLabel, activityParts } from './activityLabel'

describe('activityParts / activityLabel', () => {
  const cases = [
    [{ type: 'Running', distanceKm: 5, durationSeconds: 1530 }, 'Run', ['5 km in 25:30']],
    [{ type: 'Running', activitySessionTypeName: 'Tempo', distanceKm: 8, durationSeconds: 2400 }, 'Tempo', ['8 km in 40:00']],
    [{ type: 'Ultimate', notes: 'Camp Chilly - Opens Block 1', activitySessionTypeName: 'Club Training', durationSeconds: 7394 }, 'Camp Chilly - Opens Block 1', ['Club Training', '2h 3min']],
    [{ type: 'Ultimate', notes: 'Melbourne Ultimate Disc', activitySessionTypeName: 'Pod', durationSeconds: 3600 }, 'Ultimate', ['Pod', '1h 0min']],
    [{ type: 'Ultimate', notes: 'pod', activitySessionTypeName: 'Pod', durationSeconds: 3600 }, 'Pod', ['1h 0min']],
    [{ type: 'Ultimate', notes: null, durationSeconds: 1800 }, 'Ultimate', ['30min']],
  ]
  it.each(cases)('splits %j into title and details, joined by the one-line label', (activity, title, meta) => {
    expect(activityParts(activity)).toEqual({ title, meta })
    expect(activityLabel(activity)).toBe([title, ...meta].join(' · '))
  })
})
