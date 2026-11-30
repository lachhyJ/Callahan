// Remembers where you were in the Dashboard area (a club session, a report, an
// exercise...) so the Dashboard tab can put you back there after a detour to
// the Workout tab, instead of dropping you on the Dashboard root to dig your
// way back. Only honoured for a short window: after that, the tab means
// "Dashboard" again.
const KEY = 'callahan_dashboard_resume'
export const RESUME_WINDOW_MS = 15 * 60 * 1000

export function saveDashboardResume(to, at = Date.now()) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ to, at }))
  } catch {
    /* storage unavailable: the tab just falls back to the Dashboard root */
  }
}

// The remembered location, or null if there is none, it is the Dashboard root
// itself, or it has gone stale.
export function loadDashboardResume(now = Date.now()) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY))
    if (!saved || typeof saved.to !== 'string' || typeof saved.at !== 'number') return null
    if (saved.to === '/dashboard' || now - saved.at > RESUME_WINDOW_MS) return null
    return saved.to
  } catch {
    return null
  }
}
