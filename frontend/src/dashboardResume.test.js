import { beforeEach, describe, expect, it } from 'vitest'
import { loadDashboardResume, RESUME_WINDOW_MS, saveDashboardResume } from './dashboardResume'

describe('dashboardResume', () => {
  beforeEach(() => {
    const store = new Map()
    globalThis.sessionStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    }
  })

  it('returns nothing when nothing was saved', () => {
    expect(loadDashboardResume()).toBeNull()
  })

  it('returns a fresh location', () => {
    saveDashboardResume('/club-sessions/12', 1000)
    expect(loadDashboardResume(1000 + 60_000)).toBe('/club-sessions/12')
  })

  it('expires after the window', () => {
    saveDashboardResume('/club-sessions/12', 1000)
    expect(loadDashboardResume(1000 + RESUME_WINDOW_MS + 1)).toBeNull()
  })

  it('ignores the dashboard root', () => {
    saveDashboardResume('/dashboard', 1000)
    expect(loadDashboardResume(1000)).toBeNull()
  })

  it('survives corrupt storage', () => {
    sessionStorage.setItem('callahan_dashboard_resume', '{nope')
    expect(loadDashboardResume()).toBeNull()
  })
})
