import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { getActivities, getLatestWellness, getNextMilestone, getRoutines, getMonthlyReports, getTournaments, getPendingGarminStrength, getWellness, getWellnessInsight, getWorkoutSessions, markMonthlyReportViewed } from '../api/client'
import { peekCache, staleWhileRevalidate } from '../swrCache'
import { wellnessRange } from '../wellnessMetrics'
import { STATUS_BAND_DAYS, STATUS_LOOKBACK_DAYS, WELLNESS_ROWS_CACHE_KEY } from '../trainingStatus'
import { isoDate, startOfWeek, trainingDayIso } from '../dateUtils'
import WellnessCard from '../components/WellnessCard'
import DayDetailSheet from '../components/DayDetailSheet'
import SyncGarminButton from '../components/SyncGarminButton'
import BuildFooter from '../components/BuildFooter'
import WatchTokenBanner from '../components/WatchTokenBanner'
import TimeZoneSetting from '../components/TimeZoneSetting'
import TrainingModeSetting from '../components/TrainingModeSetting'
import { MONTH_NAMES } from '../utils/format'
import { activityDots, isTournamentDay, tournamentsByDay } from '../utils/calendarGlyphs'
import { upcomingMilestone } from '../utils/milestone'
import { ANKLE_ROUTINE_ID, ANKLE_WEEKLY_TARGET, routineDaysThisWeek } from '../utils/routineWeek'
import { trackAction } from '../usage'
import { CalendarIcon, ChartIcon, CheckIcon, ChevronRightIcon, DocumentIcon, HistoryIcon, ListIcon, ReportIcon, SyncIcon, TaperIcon, TrashIcon } from '../icons'


const WEEKDAY_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
const MONTH_FORMAT = { month: 'long', year: 'numeric' }

// Calendar day-cell glyphs (shape maps + the multi-tag fan-out) live in
// ../utils/calendarGlyphs.

// Three-column grid the layout was built for; rows fill left to right.
const QUICK_LINKS = [
  { to: '/trends', label: 'Trends', Icon: ChartIcon },
  { to: '/program', label: 'Program', Icon: DocumentIcon },
  { to: '/plan', label: 'Planner', Icon: CalendarIcon },
  { to: '/routines', label: 'Routines', Icon: CheckIcon },
  { to: '/taper', label: 'Tapering', Icon: TaperIcon },
  { to: '/reports', label: 'Reports', Icon: ReportIcon },
  { to: '/ultimate', label: 'Ultimate', Icon: HistoryIcon },
  { to: '/exercises', label: 'Exercises', Icon: ListIcon },
]

// Monday-first grid: leading/trailing cells from adjacent months are left blank
// (no number, not interactive) rather than shown faded — matches the reference
// this was modeled on and keeps the grid free of a second visual weight class.
function buildMonthGrid(year, month) {
  const firstOfMonth = new Date(year, month, 1)
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const leadingBlanks = (firstOfMonth.getDay() + 6) % 7 // Mon=0 ... Sun=6

  const cells = []
  for (let i = 0; i < leadingBlanks; i++) cells.push(null)
  for (let day = 1; day <= daysInMonth; day++) cells.push(new Date(year, month, day))
  while (cells.length % 7 !== 0) cells.push(null)

  const weeks = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return weeks
}

// Rolling window: `weekCount` Monday-first weeks ending with the week that
// contains `anchorDate`. Every cell is a real date (no leading/trailing blanks),
// so the grid height is fixed regardless of where month boundaries fall.
// Local midnight of the current training day, as a Date.
function trainingDayDate() {
  return new Date(`${trainingDayIso()}T00:00:00`)
}

function buildRollingWeeks(anchorDate, weekCount = 6) {
  const endWeekStart = startOfWeek(anchorDate)
  const weeks = []
  for (let w = 0; w < weekCount; w++) {
    const offset = (w - (weekCount - 1)) * 7 // -35, -28, ... , 0
    const week = []
    for (let d = 0; d < 7; d++) {
      week.push(new Date(endWeekStart.getFullYear(), endWeekStart.getMonth(), endWeekStart.getDate() + offset + d))
    }
    weeks.push(week)
  }
  return weeks
}

// The calendar view (rolling vs. month) is remembered for 90 minutes from the
// last toggle - long enough to hold "month" for the duration of a workout, but
// a cold open later in the day drops back to the rolling default. The stored
// timestamp is never refreshed on read, so opening the app doesn't extend it.
const CALENDAR_VIEW_KEY = 'callahan.calendarView'
const CALENDAR_VIEW_TTL_MS = 90 * 60 * 1000

function readStoredCalendarView() {
  try {
    const stored = JSON.parse(localStorage.getItem(CALENDAR_VIEW_KEY))
    if (stored?.mode === 'month' && Date.now() - stored.ts < CALENDAR_VIEW_TTL_MS) return 'month'
  } catch {
    // no/blocked/malformed storage - fall through to the default
  }
  return 'rolling'
}

function writeStoredCalendarView(mode) {
  try {
    localStorage.setItem(CALENDAR_VIEW_KEY, JSON.stringify({ mode, ts: Date.now() }))
  } catch {
    // storage unavailable - the view just won't persist, which is fine
  }
}

export default function DashboardPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const [workouts, setWorkouts] = useState(null)
  const [activities, setActivities] = useState(null)
  const [error, setError] = useState(null)
  const [cursor, setCursor] = useState(() => {
    const day = trainingDayDate()
    return { year: day.getFullYear(), month: day.getMonth() }
  })
  const [calendarView, setCalendarView] = useState(readStoredCalendarView)
  const [selectedDate, setSelectedDate] = useState(null)
  // Seeded from the last session's cache so the wellness card is in the first
  // render; the idle-deferred revalidate below only swaps in fresh data. Without
  // this the card waited on the idle callback and then popped in above the grid.
  const [wellness, setWellness] = useState(() => peekCache('wellness-latest'))
  const [routines, setRoutines] = useState(() => peekCache('routines'))
  const [wellnessInsight, setWellnessInsight] = useState(() => peekCache('wellness-insight'))
  const [wellnessRows, setWellnessRows] = useState(() => peekCache(WELLNESS_ROWS_CACHE_KEY))
  const [savedMessage, setSavedMessage] = useState(location.state?.savedMessage ?? null)
  const [syncResult, setSyncResult] = useState(null) // { text, isError } from the header Sync button
  const [unviewedReport, setUnviewedReport] = useState(null)
  const [pendingGarminCount, setPendingGarminCount] = useState(0)
  const [nextMilestone, setNextMilestone] = useState(() => peekCache('next-milestone'))
  const [tournaments, setTournaments] = useState(() => peekCache('dashboard-tournaments'))

  useEffect(() => {
    // Deliberately deferred behind the critical workouts/activities fetch
    // (loadSessions below) rather than fired in parallel with it on mount -
    // every fetch competes for the same Cloudflare-tunnel round-trip budget,
    // and none of this feeds first paint. requestIdleCallback (with a
    // setTimeout fallback for Safari/WKWebView, which doesn't have it) lets
    // the calendar's own fetches get a head start on the connection.
    // Own effect, own silent catch - a wellness fetch failure must never
    // blank the whole dashboard the way the workouts/activities Promise.all
    // below does via the page-level `error` state.
    const runIdle = window.requestIdleCallback ?? ((cb) => setTimeout(cb, 200))
    const cancelIdle = window.cancelIdleCallback ?? clearTimeout
    const handle = runIdle(() => {
      staleWhileRevalidate('wellness-latest', getLatestWellness, setWellness).catch(() => {})
      staleWhileRevalidate('wellness-insight', getWellnessInsight, setWellnessInsight).catch(() => {})
      staleWhileRevalidate('routines', getRoutines, setRoutines).catch(() => {})
      const { start, end } = wellnessRange(STATUS_BAND_DAYS + STATUS_LOOKBACK_DAYS)
      staleWhileRevalidate(
        WELLNESS_ROWS_CACHE_KEY,
        () => getWellness(start, end),
        setWellnessRows,
      ).catch(() => {})
      getPendingGarminStrength().then((items) => setPendingGarminCount(items.length)).catch(() => {})
      // A CalDAV read on the server, so it's cached and never holds up first paint.
      staleWhileRevalidate('next-milestone', getNextMilestone, setNextMilestone).catch(() => {})
      // Tournament dates tint the grid ahead of time; not needed for first paint.
      staleWhileRevalidate('dashboard-tournaments', getTournaments, setTournaments).catch(() => {})
    })
    return () => cancelIdle(handle)
  }, [])

  useEffect(() => {
    const runIdle = window.requestIdleCallback ?? ((cb) => setTimeout(cb, 200))
    const cancelIdle = window.cancelIdleCallback ?? clearTimeout
    const handle = runIdle(() => {
      staleWhileRevalidate('monthly-reports', getMonthlyReports, (reports) => {
        // Newest first from the API. Only nudge about a month that has
        // actually ended — the API also returns the current, in-progress
        // month as a provisional entry, and surfacing that produces a
        // misleading "Down month — 0 sessions" headline early in the month.
        const now = new Date()
        const currentMonthKey = now.getFullYear() * 12 + now.getMonth()
        const latestUnviewed = reports.find(
          (r) => !r.viewed && r.year * 12 + (r.month - 1) < currentMonthKey,
        )
        setUnviewedReport(latestUnviewed ?? null)
      }).catch(() => {})
    })
    return () => cancelIdle(handle)
  }, [])

  // Without a "shown" event, zero open/dismiss rows can't distinguish a banner
  // nobody tapped from one that never rendered. Keyed on the report so the
  // cached-then-fresh double callback above counts once.
  const bannerReportKey = unviewedReport ? `${unviewedReport.year}-${unviewedReport.month}` : null
  useEffect(() => {
    if (bannerReportKey) trackAction('report-banner', 'shown')
  }, [bannerReportKey])

  function dismissUnviewedReport() {
    if (!unviewedReport) return
    trackAction('report-banner', 'dismiss')
    markMonthlyReportViewed(unviewedReport.year, unviewedReport.month).catch(() => {})
    setUnviewedReport(null)
  }

  useEffect(() => {
    if (!savedMessage) return
    const timeout = setTimeout(() => setSavedMessage(null), 4000)
    return () => clearTimeout(timeout)
  }, [savedMessage])

  useEffect(() => {
    if (!syncResult) return
    const timeout = setTimeout(() => setSyncResult(null), 6000)
    return () => clearTimeout(timeout)
  }, [syncResult])

  function loadSessions() {
    // Stale-while-revalidate: setWorkouts/setActivities fire immediately with
    // last launch's cached response (if any), painting the calendar before
    // the network round-trip even starts, then fire again with the live
    // result once it lands. See swrCache.js.
    const workoutsPromise = staleWhileRevalidate(
      'workoutsessions', getWorkoutSessions, setWorkouts,
    )
    const activitiesPromise = staleWhileRevalidate(
      'activities', getActivities, setActivities,
    )
    Promise.all([workoutsPromise, activitiesPromise])
      .catch((err) => setError(err.message))
  }

  useEffect(loadSessions, [])

  const byDate = useMemo(() => {
    const map = new Map()
    for (const w of workouts ?? []) {
      const entry = map.get(w.date) ?? { workouts: [], runs: [] }
      entry.workouts.push(w)
      map.set(w.date, entry)
    }
    for (const a of activities ?? []) {
      const entry = map.get(a.date) ?? { workouts: [], runs: [] }
      entry.runs.push(a)
      map.set(a.date, entry)
    }
    return map
  }, [workouts, activities])

  const tournamentDays = useMemo(() => tournamentsByDay(tournaments), [tournaments])

  if (error) return <main className="page"><p className="error">{error}</p></main>
  if (workouts === null || activities === null) return <main className="page"><p>Loading dashboard…</p></main>

  const hasAnyHistory = workouts.length > 0 || activities.length > 0
  // "Today" on the grid follows the training-day cutoff (see trainingDayIso),
  // matching where a session logged at 01:00 is filed. Wellness is the
  // exception below: Garmin keys it by the date the sleep ended.
  const now = trainingDayDate()
  const isMonthView = calendarView === 'month'
  const weeks = isMonthView ? buildMonthGrid(cursor.year, cursor.month) : buildRollingWeeks(now)
  const todayIso = trainingDayIso()
  const currentWeekStartIso = isoDate(startOfWeek(now))
  const wellnessTodayIso = isoDate(new Date())
  const monthLabel = new Date(cursor.year, cursor.month, 1).toLocaleDateString(undefined, MONTH_FORMAT)
  const isViewingCurrentMonth = cursor.year === now.getFullYear() && cursor.month === now.getMonth()
  const selectedEntry = selectedDate ? byDate.get(selectedDate) : null
  const milestone = upcomingMilestone(nextMilestone, todayIso)

  function changeMonth(delta) {
    setSelectedDate(null)
    setCursor((prev) => {
      const d = new Date(prev.year, prev.month + delta, 1)
      return { year: d.getFullYear(), month: d.getMonth() }
    })
  }

  function goToCurrentMonth() {
    setSelectedDate(null)
    setCursor({ year: now.getFullYear(), month: now.getMonth() })
  }

  function toggleCalendarView() {
    const next = isMonthView ? 'rolling' : 'month'
    trackAction('calendar-view', next)
    setSelectedDate(null)
    if (next === 'month') setCursor({ year: now.getFullYear(), month: now.getMonth() })
    setCalendarView(next)
    writeStoredCalendarView(next)
  }

  return (
    <main className="page dashboard-page">
      <h1 className="sr-only">Dashboard</h1>
      <WatchTokenBanner />
      <div className="dashboard-header">
        <div className="dashboard-header-actions">
          <button type="button" className="calendar-view-toggle" onClick={toggleCalendarView}>
            {isMonthView ? 'Recent' : 'Month view'}
          </button>
          <SyncGarminButton variant="icon" onSynced={loadSessions} onResult={setSyncResult} />
          {pendingGarminCount > 0 && (
            <Link to="/garmin-strength-review" className="icon-link garmin-strength-review-link" aria-label="Garmin strength activities to review">
              <SyncIcon />
              <span className="icon-link-badge">{pendingGarminCount}</span>
            </Link>
          )}
          <Link to="/recently-deleted" className="icon-link" aria-label="Recently deleted">
            <TrashIcon />
          </Link>
        </div>
      </div>

      {savedMessage && (
        <p className="save-confirmation"><CheckIcon /> {savedMessage}</p>
      )}

      {syncResult && (
        <p className={syncResult.isError ? 'save-confirmation error' : 'save-confirmation'}>
          {!syncResult.isError && <CheckIcon />} {syncResult.text}
        </p>
      )}

      {isMonthView && (
        <div className="calendar-nav">
          <button type="button" className="secondary-btn calendar-nav-btn" onClick={() => changeMonth(-1)} aria-label="Previous month">
            ‹
          </button>
          <span className="calendar-month-label">{monthLabel}</span>
          <button type="button" className="secondary-btn calendar-nav-btn" onClick={() => changeMonth(1)} aria-label="Next month">
            ›
          </button>
          {!isViewingCurrentMonth && (
            <button type="button" className="calendar-view-toggle calendar-today-btn" onClick={goToCurrentMonth}>
              Today
            </button>
          )}
        </div>
      )}

      {!hasAnyHistory && (
        <div className="empty-state section-gap">
          <p>No sessions logged yet — once you finish a workout or run, it'll show up here.</p>
          <Link to="/" className="custom-workout-link">Start a workout</Link>
        </div>
      )}

      <div className="calendar-grid">
        <div className="calendar-weekday calendar-gutter-spacer" />
        {WEEKDAY_LABELS.map((label, i) => (
          <div key={i} className="calendar-weekday">{label}</div>
        ))}
        {weeks.flatMap((week, wi) => {
          const firstRealDate = week.find((d) => d)
          const weekStartIso = firstRealDate ? isoDate(startOfWeek(firstRealDate)) : null

          // Rolling view spans month boundaries, so mark the row that contains a
          // 1st (never the top row - nothing above it to divide from) and tag
          // its gutter with the new month's name.
          const firstOfMonthCell = !isMonthView && wi > 0 ? week.find((d) => d && d.getDate() === 1) : null
          const monthTag = firstOfMonthCell
            ? firstOfMonthCell.toLocaleDateString(undefined, { month: 'short' })
            : null

          const dayCells = week.map((date, di) => {
            if (!date) return <div key={`${wi}-${di}`} className="calendar-cell calendar-cell-blank" />
            const iso = isoDate(date)
            const entry = byDate.get(iso)
            const hasWorkout = entry?.workouts.length > 0
            // One dot per distinct coloured shape across every session-type tag
            // on the day's activities — a Field 1 + Throws activity shows both a
            // blue triangle and a teal ring.
            const dots = activityDots(entry?.runs ?? [])
            const hasData = hasWorkout || dots.length > 0
            // From the tournament's own dates (so upcoming ones show), or from a logged
            // activity linked to one (covers a game played outside the listed dates).
            const tournament = tournamentDays.get(iso) ?? null
            const isTournament = tournament != null || isTournamentDay(entry?.runs)
            const isToday = iso === todayIso
            const isSelected = iso === selectedDate
            // The next review or test day is tinted and tappable even with nothing logged,
            // so the day sheet can say what it is.
            const isMilestone = milestone?.day === iso

            const dayNumber = (
              <span className={isToday ? 'calendar-day-number today' : 'calendar-day-number'}>{date.getDate()}</span>
            )

            // Milestone and tournament days are tinted and tappable even with nothing
            // logged, so the day sheet can say what they are.
            if (!hasData && !isMilestone && !tournament) {
              return (
                <div key={iso} className={`calendar-cell${isToday ? ' calendar-cell-today' : ''}`}>
                  {dayNumber}
                </div>
              )
            }

            return (
              <button
                key={iso}
                type="button"
                className={`calendar-cell calendar-cell-active${isTournament ? ' calendar-cell-tournament' : ''}${isMilestone ? ' calendar-cell-milestone' : ''}${isToday ? ' calendar-cell-today' : ''}${isSelected ? ' selected' : ''}`}
                aria-label={isMilestone || tournament
                  ? [date.getDate(), tournament?.name, isMilestone ? milestone.label : null].filter(Boolean).join(', ')
                  : undefined}
                onClick={() => { trackAction('calendar-day', isSelected ? 'deselect' : 'select'); setSelectedDate(isSelected ? null : iso) }}
              >
                {dayNumber}
                {/* No empty dot row on a tinted-only day, so its number stays level with its neighbours. */}
                {hasData && (
                  <span className="calendar-dots">
                    {hasWorkout && <span className="calendar-dot calendar-dot-workout" />}
                    {dots.map((d) => <span key={d.key} className={d.className} />)}
                  </span>
                )}
              </button>
            )
          })

          const isFutureWeek = weekStartIso && weekStartIso > currentWeekStartIso
          const gutter = weekStartIso && !isFutureWeek ? (
            <button
              key={`gutter-${wi}`}
              type="button"
              className="calendar-week-gutter"
              aria-label={`View sessions for the week of ${weekStartIso}`}
              onClick={() => { trackAction('calendar-gutter', weekStartIso); navigate(`/history?week=${weekStartIso}`) }}
            >
              {monthTag && <span className="calendar-gutter-month">{monthTag}</span>}
              <ChevronRightIcon />
            </button>
          ) : (
            <div key={`gutter-${wi}`} className="calendar-week-gutter calendar-cell-blank" />
          )

          const divider = monthTag
            ? <div key={`divider-${wi}`} className="calendar-month-divider" />
            : null

          return divider ? [divider, gutter, ...dayCells] : [gutter, ...dayCells]
        })}
      </div>

      {wellness && (
        <div className="section-gap">
          <WellnessCard wellness={wellness} todayIso={wellnessTodayIso} insight={wellnessInsight} rows={wellnessRows} />
        </div>
      )}

      <div className="quick-links-grid section-gap">
        {QUICK_LINKS.map(({ to, label, Icon }) => {
          // The Routines tile carries the ankle circuit's count for the week: the doc asks for
          // at least 3, and the tile is the one-tap way in to tick it.
          const ankleDays = to === '/routines' && routines
            ? routineDaysThisWeek(routines.find((r) => r.id === ANKLE_ROUTINE_ID), todayIso)
            : null
          return (
            <Link key={to} to={to} className="quick-link-tile" onClick={() => trackAction('quick-link', to)}>
              <Icon />
              <span>{label}</span>
              {ankleDays !== null && (
                <small className={`quick-link-count${ankleDays >= ANKLE_WEEKLY_TARGET ? ' quick-link-count-met' : ''}`}>
                  Ankle {ankleDays}/{ANKLE_WEEKLY_TARGET}
                </small>
              )}
            </Link>
          )
        })}
      </div>

      {unviewedReport && (
        <div className="save-confirmation section-gap" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Link to={`/reports/${unviewedReport.year}/${unviewedReport.month}`} onClick={() => trackAction('report-banner', 'open')}>
            {MONTH_NAMES[unviewedReport.month - 1]} {unviewedReport.year} report is ready — {unviewedReport.headlineVerdict}
          </Link>
          <button type="button" className="secondary-btn" onClick={dismissUnviewedReport}>Dismiss</button>
        </div>
      )}

      <DayDetailSheet
        date={selectedDate}
        entry={selectedEntry}
        milestone={selectedDate && selectedDate === milestone?.day ? milestone.label : null}
        tournament={selectedDate ? tournamentDays.get(selectedDate) ?? null : null}
        onClose={() => setSelectedDate(null)}
      />

      <TrainingModeSetting />
      <TimeZoneSetting />
      <Link to="/quotes" className="footer-link section-gap">Lock screen quotes</Link>
      <BuildFooter />
    </main>
  )
}
