import { useEffect, useRef, useState } from 'react'
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import { AuthProvider, useAuth } from './auth/AuthContext'
import { daysUntil, getNativeStatus } from './nativeInfo'
import { abandonWorkout } from './abandonWorkout'
import { loadActiveWorkout, onActiveWorkoutChange, unfinishedElsewhere } from './activeWorkout'
import { runningEntryScript, startStaleBundleCheck } from './staleBundle'
import { clearRestTimer, loadRestTimer, onRestTimerChange } from './restTimer'
import { isNativeAudio, playBeepNow } from './audio'
import { isRestOver } from './restExpiry'
import { formatClock } from './utils/format'
import ErrorBoundary from './components/ErrorBoundary'
import TimeZonePrompt from './components/TimeZonePrompt'
import { startUsageTracking, trackAction, trackRoute } from './usage'
import { hydratePlateCalcSettings } from './plateCalc'
import { useLockDocumentScroll, useScrollFocusedFieldIntoView } from './useKeyboardInset'
import { useScrollRestoration } from './useScrollRestoration'
import { loadDashboardResume, saveDashboardResume } from './dashboardResume'
import { saveLastScreen, widgetTarget } from './widgetOpen'
import { BackIcon, DashboardIcon, PlayIcon, WorkoutIcon } from './icons'
import LoginPage from './pages/LoginPage'
import WorkoutTemplatesPage from './pages/WorkoutTemplatesPage'
import ActiveWorkoutPage from './pages/ActiveWorkoutPage'
import LogActivityPage from './pages/LogActivityPage'
import HistoryPage from './pages/HistoryPage'
import DashboardPage from './pages/DashboardPage'
import ExerciseDetailPage from './pages/ExerciseDetailPage'
import ExercisesListPage from './pages/ExercisesListPage'
import WorkoutSessionDetailPage from './pages/WorkoutSessionDetailPage'
import UltimateGameDetailPage from './pages/UltimateGameDetailPage'
import GamesListPage from './pages/GamesListPage'
import TournamentDetailPage from './pages/TournamentDetailPage'
import TrendsPage from './pages/TrendsPage'
import ProgramPage from './pages/ProgramPage'
import RoutinesPage from './pages/RoutinesPage'
import PlanPage from './pages/PlanPage'
import TaperPage from './pages/TaperPage'
import WellnessPage from './pages/WellnessPage'
import RecentlyDeletedPage from './pages/RecentlyDeletedPage'
import GarminStrengthReviewPage from './pages/GarminStrengthReviewPage'
import ReportsPage from './pages/ReportsPage'
import ReportDetailPage from './pages/ReportDetailPage'
import QuotesPage from './pages/QuotesPage'
import SeasonDetailPage from './pages/SeasonDetailPage'
import ClubSessionsPage from './pages/ClubSessionsPage'
import ClubSessionPage from './pages/ClubSessionPage'
import GameplayPage from './pages/GameplayPage'
import './App.css'

const DASHBOARD_TAB = { to: '/dashboard', label: 'Dashboard', Icon: DashboardIcon }

// Routes reached by drilling down from somewhere else, rather than the
// bottom tabs or a top-level action — these get a Back button in the top
// bar. Everything else (Workout, Dashboard, Login, an active workout, the
// two logging forms) has its own way out already.
const BACK_LINK_ROUTES = ['/history', '/exercises', '/trends', '/program', '/recently-deleted', '/garmin-strength-review', '/reports', '/wellness', '/plan', '/routines', '/taper', '/ultimate', '/quotes', '/club-sessions']

function showsBackLink(pathname) {
  return BACK_LINK_ROUTES.includes(pathname)
    || pathname.startsWith('/exercises/')
    || pathname.startsWith('/sessions/')
    || pathname.startsWith('/reports/')
    || pathname.startsWith('/activities/')
    || pathname.startsWith('/tournaments/')
    || pathname.startsWith('/seasons/')
    || pathname.startsWith('/club-sessions/')
}


function inDashboardArea(pathname) {
  return pathname.startsWith('/dashboard') || showsBackLink(pathname)
}

// Stamps the Dashboard-area location on entry and again on the way out, so the
// resume window counts from when you left, not from when you arrived.
function useDashboardResumeTracking() {
  const { pathname, search } = useLocation()
  useEffect(() => {
    if (!inDashboardArea(pathname)) return undefined
    const to = pathname + search
    saveDashboardResume(to)
    return () => saveDashboardResume(to)
  }, [pathname, search])
}

// Remembers the screen you left the app on, and answers a widget tap with it
// (or the Dashboard). Saved only on leaving: a cold start mounts on "/" first,
// which must not overwrite it.
function useWidgetOpen() {
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  navigateRef.current = navigate

  useEffect(() => {
    const here = () => window.location.pathname + window.location.search
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') saveLastScreen(here())
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.__callahanOpen = () => {
      const to = widgetTarget(loadActiveWorkout())
      // Already there: leave the page mounted, with whatever is typed into it.
      if (to !== here()) navigateRef.current(to)
    }
    if (window.__callahanOpenPending) {
      window.__callahanOpenPending = false
      window.__callahanOpen()
    }
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      delete window.__callahanOpen
    }
  }, [])
}

function ProtectedRoute({ children }) {
  const { isAuthenticated } = useAuth()
  if (!isAuthenticated) return <Navigate to="/login" replace />
  return children
}

// Same logic as the Back button. history.state.idx is react-router's own
// index into the session history stack. idx === 0 means there's nothing
// before us in *this* session's history, so navigate(-1) (bare browser
// back) would walk off the top of the stack onto whatever document the
// webview happens to have one entry back — which after a PWA resume can be
// a stale bfcached page from before a deploy. Route to an explicit parent
// instead of popping the document in that case.
function goBack(navigate) {
  if (window.history.state?.idx === 0) {
    trackAction('back', 'fallback-dashboard')
    navigate('/dashboard')
  } else {
    trackAction('back', 'history-pop')
    navigate(-1)
  }
}

// Swipe right from the left screen edge = Back, on the same routes that show
// the Back button. A WKWebView only gives the native edge-swipe if the wrap
// enables it, and a PWA never does, so this is done in JS.
const EDGE_START_PX = 28
const EDGE_MIN_DX = 70
function useEdgeSwipeBack(enabled, onBack) {
  const backRef = useRef(onBack)
  backRef.current = onBack
  useEffect(() => {
    if (!enabled) return undefined
    let start = null
    const onStart = (e) => {
      const t = e.touches[0]
      start = e.touches.length === 1 && t.clientX <= EDGE_START_PX ? { x: t.clientX, y: t.clientY } : null
    }
    const onEnd = (e) => {
      if (!start) return
      const t = e.changedTouches[0]
      const dx = t.clientX - start.x
      const dy = Math.abs(t.clientY - start.y)
      start = null
      if (dx >= EDGE_MIN_DX && dy < dx / 2) backRef.current()
    }
    const cancel = () => { start = null }
    document.addEventListener('touchstart', onStart, { passive: true })
    document.addEventListener('touchend', onEnd, { passive: true })
    document.addEventListener('touchcancel', cancel, { passive: true })
    return () => {
      document.removeEventListener('touchstart', onStart)
      document.removeEventListener('touchend', onEnd)
      document.removeEventListener('touchcancel', cancel)
    }
  }, [enabled])
}

function TopBar() {
  const { logout } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [activeWorkout, setActiveWorkout] = useState(() => loadActiveWorkout())

  useEffect(() => onActiveWorkoutChange(() => setActiveWorkout(loadActiveWorkout())), [])

  const onThatWorkout = activeWorkout && location.pathname === `/workout/${activeWorkout.templateId}`
  const showResume = activeWorkout && !onThatWorkout
  const showBack = showsBackLink(location.pathname)

  function handleLogout() {
    const question = activeWorkout
      ? 'Log out? Your unfinished workout will be deleted from this device.'
      : 'Log out?'
    if (!window.confirm(question)) return
    abandonWorkout()
    logout()
  }

  const handleBack = () => goBack(navigate)

  useEdgeSwipeBack(showBack, handleBack)

  return (
    <div className={showResume ? 'top-bar' : 'top-bar idle'}>
      <div className="top-bar-left">
        {showBack && (
          <button type="button" className="back-link" onClick={handleBack}><BackIcon /> Back</button>
        )}
      </div>
      <div className="top-bar-right">
        {showResume && (
          <NavLink to={`/workout/${activeWorkout.templateId}`} className="resume-link" onClick={() => trackAction('resume-workout')}>
            <PlayIcon /> Resume
          </NavLink>
        )}
        <button type="button" className="logout-btn" onClick={handleLogout}>Log out</button>
      </div>
    </div>
  )
}

function BottomTabBar() {
  const [activeWorkout, setActiveWorkout] = useState(() => loadActiveWorkout())

  useEffect(() => onActiveWorkoutChange(() => setActiveWorkout(loadActiveWorkout())), [])

  const workoutTab = activeWorkout
    ? { to: `/workout/${activeWorkout.templateId}`, label: 'Workout', Icon: WorkoutIcon, end: true }
    : { to: '/', label: 'Workout', Icon: WorkoutIcon, end: true }
  const location = useLocation()
  const navigate = useNavigate()
  const tabs = [workoutTab, { ...DASHBOARD_TAB, end: false }]

  return (
    <nav className="bottom-tab-bar">
      {tabs.map(({ to, label, Icon, end }) => (
        <NavLink key={label} to={to} end={end} className="tab-link" onClick={(e) => {
          trackAction('bottom-tab', label)
          // Coming back to Dashboard from elsewhere: reopen the page you were
          // last on there (if recent) rather than the Dashboard root.
          if (to === DASHBOARD_TAB.to && !inDashboardArea(location.pathname)) {
            const resume = loadDashboardResume()
            if (resume) {
              e.preventDefault()
              trackAction('dashboard-resume')
              navigate(resume)
            }
          }
        }}>
          <Icon />
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  )
}

// Persistent rest-timer countdown shown on every page except the matching
// active workout page itself, which already renders its own full rest bar
// and owns the tick/expiry/beep logic while mounted. This bar takes over
// that responsibility the moment the athlete navigates away, so the
// countdown (and the alert when it hits zero) still happens if they've gone
// to check the dashboard or program mid-rest.
function useGlobalRestTimer() {
  const location = useLocation()
  const [restTimer, setRestTimer] = useState(() => loadRestTimer())
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => onRestTimerChange(() => setRestTimer(loadRestTimer())), [])

  const onActiveWorkoutPage = restTimer && location.pathname === `/workout/${restTimer.templateId}`
  const isTicking = restTimer && !onActiveWorkoutPage

  useEffect(() => {
    if (!isTicking) return
    const interval = setInterval(() => setNow(Date.now()), 1000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') setNow(Date.now())
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [isTicking])

  useEffect(() => {
    if (!isTicking) return
    if (isRestOver(restTimer.endAt, now)) {
      // In-app beep when the rest ends on another in-app screen. Foreground
      // only (this ticks only while visible); backgrounded relies on the push.
      // Web only: natively the beep was armed on the audio clock and has already
      // sounded, so playing it here doubled it when the app came to the front.
      if (!isNativeAudio) playBeepNow()
      clearRestTimer()
      setRestTimer(null)
    }
  }, [now, isTicking, restTimer])

  return { restTimer, isTicking, now }
}

function GlobalRestBar({ restTimer, isTicking, now }) {
  const navigate = useNavigate()

  if (!isTicking) return null

  const remainingSeconds = Math.max(0, Math.round((restTimer.endAt - now) / 1000))

  return (
    <button type="button" className="global-rest-bar" onClick={() => { trackAction('rest-bar-tap'); navigate(`/workout/${restTimer.templateId}`) }}>
      <span className="resting-dot" />
      <span className="global-rest-bar-label">{restTimer.restLabel ?? 'Resting'} — {restTimer.exerciseName}</span>
      <span className="rest-countdown-mini">{formatClock(remainingSeconds)}</span>
    </button>
  )
}

// Days until the free-provisioning profile stops letting the app launch at
// all. The local notification (AppInfoPlugin.swift) is the half that
// still reaches the phone once that happens — this banner is only visible
// in the days before, while the app can still be opened.
const BANNER_WINDOW_DAYS = 2
const BANNER_DISMISS_KEY = 'callahan_provisioning_banner_dismissed_on'

function ProvisioningBanner() {
  const [nativeStatus, setNativeStatus] = useState(null)
  const [dismissedOn, setDismissedOn] = useState(() => {
    try {
      return localStorage.getItem(BANNER_DISMISS_KEY)
    } catch {
      return null
    }
  })

  useEffect(() => { getNativeStatus().then(setNativeStatus) }, [])

  const expiresAt = nativeStatus?.provisioningExpiresAt
  if (!expiresAt) return null

  const days = daysUntil(expiresAt)
  if (days > BANNER_WINDOW_DAYS) return null

  const today = new Date().toDateString()
  if (dismissedOn === today) return null

  function dismiss() {
    try {
      localStorage.setItem(BANNER_DISMISS_KEY, today)
    } catch {
      /* ignore — worst case the banner reappears sooner than intended */
    }
    setDismissedOn(today)
  }

  const whenText = days <= 0 ? 'today' : days === 1 ? 'in 1 day' : `in ${days} days`

  return (
    <div className="provisioning-banner">
      <span>Free-provisioning signing expires {whenText} — rebuild from Xcode (⌘R) to keep it running.</span>
      <button type="button" className="secondary-btn" onClick={dismiss}>Dismiss</button>
    </div>
  )
}

// One place that sees every navigation, rather than instrumenting each Link.
function useRouteTracking(isAuthenticated) {
  const location = useLocation()
  useEffect(() => startUsageTracking(), [])
  useEffect(() => {
    if (isAuthenticated) trackRoute(location.pathname)
  }, [location.pathname, isAuthenticated])
}

// A link to another workout goes back to the unfinished one instead of replacing it.
function WorkoutRoute() {
  const { templateId } = useParams()
  const unfinished = unfinishedElsewhere(templateId)
  return unfinished ? <Navigate to={unfinished} replace /> : <ActiveWorkoutPage />
}

function AppRoutes() {
  const { pathname } = useLocation()
  const { isAuthenticated } = useAuth()
  const { restTimer, isTicking, now } = useGlobalRestTimer()
  useRouteTracking(isAuthenticated)
  useDashboardResumeTracking()
  useWidgetOpen()
  useLockDocumentScroll()
  useScrollFocusedFieldIntoView()
  useScrollRestoration()

  // Pull the server's copy of the plate-calc settings into localStorage once
  // signed in, so a custom bar weight or pared-down plate list survives the
  // browser evicting local storage.
  useEffect(() => {
    if (isAuthenticated) hydratePlateCalcSettings()
  }, [isAuthenticated])
  const showBottomNav = isAuthenticated
  // Without a TopBar there is nothing holding content clear of the status bar,
  // so the wrapper has to carry the safe-area inset itself (see .no-top-bar).
  const contentClassName = ['app-content', showBottomNav && 'with-bottom-nav', isTicking && 'with-rest-bar',
    !isAuthenticated && 'no-top-bar'].filter(Boolean).join(' ')

  return (
    <>
      {isAuthenticated && <TopBar />}
      {isAuthenticated && <ProvisioningBanner />}
      {isAuthenticated && <TimeZonePrompt />}
      {/* id: the sole scroll container (see .app-content) — pages that need to
          watch scroll position listen on this, not window. */}
      <div id="app-scroll" className={contentClassName}>
        <ErrorBoundary path={pathname}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<ProtectedRoute><WorkoutTemplatesPage /></ProtectedRoute>} />
          <Route path="/workout/custom" element={<ProtectedRoute><WorkoutRoute /></ProtectedRoute>} />
          <Route path="/workout/:templateId" element={<ProtectedRoute><WorkoutRoute /></ProtectedRoute>} />
          <Route path="/run" element={<ProtectedRoute><LogActivityPage /></ProtectedRoute>} />
          <Route path="/history" element={<ProtectedRoute><HistoryPage /></ProtectedRoute>} />
          <Route path="/dashboard" element={<ProtectedRoute><DashboardPage /></ProtectedRoute>} />
          <Route path="/exercises" element={<ProtectedRoute><ExercisesListPage /></ProtectedRoute>} />
          <Route path="/exercises/:exerciseId" element={<ProtectedRoute><ExerciseDetailPage /></ProtectedRoute>} />
          <Route path="/sessions/:sessionId" element={<ProtectedRoute><WorkoutSessionDetailPage /></ProtectedRoute>} />
          <Route path="/activities/:activityId" element={<ProtectedRoute><UltimateGameDetailPage /></ProtectedRoute>} />
          <Route path="/ultimate" element={<ProtectedRoute><GamesListPage /></ProtectedRoute>} />
          <Route path="/tournaments/:tournamentId" element={<ProtectedRoute><TournamentDetailPage /></ProtectedRoute>} />
          <Route path="/club-sessions" element={<ProtectedRoute><ClubSessionsPage /></ProtectedRoute>} />
          <Route path="/club-sessions/:sessionId" element={<ProtectedRoute><ClubSessionPage /></ProtectedRoute>} />
          <Route path="/club-sessions/:sessionId/gameplay/:blockStart" element={<ProtectedRoute><GameplayPage /></ProtectedRoute>} />
          <Route path="/seasons/:seasonId" element={<ProtectedRoute><SeasonDetailPage /></ProtectedRoute>} />
          <Route path="/trends" element={<ProtectedRoute><TrendsPage /></ProtectedRoute>} />
          <Route path="/program" element={<ProtectedRoute><ProgramPage /></ProtectedRoute>} />
          <Route path="/routines" element={<ProtectedRoute><RoutinesPage /></ProtectedRoute>} />
          <Route path="/plan" element={<ProtectedRoute><PlanPage /></ProtectedRoute>} />
          <Route path="/taper" element={<ProtectedRoute><TaperPage /></ProtectedRoute>} />
          <Route path="/wellness" element={<ProtectedRoute><WellnessPage /></ProtectedRoute>} />
          <Route path="/recently-deleted" element={<ProtectedRoute><RecentlyDeletedPage /></ProtectedRoute>} />
          <Route path="/garmin-strength-review" element={<ProtectedRoute><GarminStrengthReviewPage /></ProtectedRoute>} />
          <Route path="/quotes" element={<ProtectedRoute><QuotesPage /></ProtectedRoute>} />
          <Route path="/reports" element={<ProtectedRoute><ReportsPage /></ProtectedRoute>} />
          <Route path="/reports/:year/:month" element={<ProtectedRoute><ReportDetailPage /></ProtectedRoute>} />
          {/* Muscle balance folded into Trends — keep old bookmarks/PWA shortcuts working. */}
          <Route path="/muscle-balance" element={<Navigate to="/trends" replace />} />
        </Routes>
        </ErrorBoundary>
      </div>
      {isAuthenticated && <GlobalRestBar restTimer={restTimer} isTicking={isTicking} now={now} />}
      {showBottomNav && <BottomTabBar />}
    </>
  )
}

function App() {
  useEffect(() => startStaleBundleCheck({
    runningEntry: runningEntryScript(),
    fetchIndex: () => fetch('/', { cache: 'no-store' }).then((res) => res.text()),
    loadActiveWorkout,
    reload: () => window.location.reload(),
  }), [])
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  )
}

export default App
