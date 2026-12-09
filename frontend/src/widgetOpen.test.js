import { beforeEach, describe, expect, it } from 'vitest'
import { installStorageStub } from './test/storageStub'
import { RESUME_WINDOW_MS } from './dashboardResume'
import { saveLastScreen, widgetTarget } from './widgetOpen'

describe('widgetTarget', () => {
  const now = 1_000_000_000
  beforeEach(() => { installStorageStub() })

  it.each([
    ['recently left', null, 1000, '/trends'],
    ['left long ago', null, RESUME_WINDOW_MS + 1, '/dashboard'],
    ['left long ago mid-workout', { templateId: 3 }, RESUME_WINDOW_MS + 1, '/trends'],
  ])('%s', (_name, workout, age, expected) => {
    saveLastScreen('/trends', now - age)
    expect(widgetTarget(workout, now)).toBe(expected)
  })

  it('has nothing saved', () => {
    expect(widgetTarget(null, now)).toBe('/dashboard')
    expect(widgetTarget({ templateId: 'custom' }, now)).toBe('/workout/custom')
  })

  it('does not remember the login page', () => {
    saveLastScreen('/login', now)
    expect(widgetTarget(null, now)).toBe('/dashboard')
  })
})
