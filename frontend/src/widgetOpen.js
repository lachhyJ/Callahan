// Decides where a home screen widget tap lands: the screen you were just on if
// the app is in use (a workout is running, or you left it recently), otherwise
// the Dashboard. The native side calls window.__callahanOpen (DeepLink.swift).
import { RESUME_WINDOW_MS } from './dashboardResume'

// localStorage, not sessionStorage: it has to survive iOS killing the app.
const KEY = 'callahan_last_screen'

export function saveLastScreen(to, at = Date.now()) {
  if (to === '/login') return
  try {
    localStorage.setItem(KEY, JSON.stringify({ to, at }))
  } catch {
    /* storage unavailable: a widget tap falls back to the Dashboard */
  }
}

function loadLastScreen() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY))
    return typeof saved?.to === 'string' && typeof saved?.at === 'number' ? saved : null
  } catch {
    return null
  }
}

export function widgetTarget(activeWorkout, now = Date.now()) {
  const saved = loadLastScreen()
  if (activeWorkout) return saved?.to ?? `/workout/${activeWorkout.templateId}`
  if (saved && now - saved.at <= RESUME_WINDOW_MS) return saved.to
  return '/dashboard'
}
