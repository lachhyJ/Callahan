import { setSlotFields } from '../utils/setSlot'
import { refreshWidgets } from '../widgetRefresh'
import { logDiary } from '../audio'

// Chained onto the writes that change what the home screen widgets show (a session
// or activity logged, deleted or restored, a plan slot or routine ticked, a Garmin
// sync) so they reload now rather than at their next hourly refresh. Deliberately
// not on every write: the rest timer posts on every rest and would spam reloads.
const afterWrite = (result) => {
  refreshWidgets()
  return result
}

const API_BASE = import.meta.env.VITE_API_BASE ?? 'http://localhost:8080'

// What the native Live Activity buttons need to call the server themselves while
// this webview is suspended. Empty when logged out. Production builds use a
// same-origin API_BASE of '', which native cannot resolve, so fall back to the
// origin the webview was loaded from.
export function nativeServerConfig() {
  const token = localStorage.getItem('callahan_token')
  return token ? { serverBase: API_BASE || window.location.origin, authToken: token } : {}
}

async function apiFetch(path, options = {}) {
  const token = localStorage.getItem('callahan_token')
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...options.headers,
  }

  let res
  try {
    res = await fetch(`${API_BASE}${path}`, { ...options, headers })
  } catch {
    throw new Error(
      navigator.onLine
        ? "Couldn't reach the server. Try again in a moment."
        : "You're offline — reconnect and try again."
    )
  }

  if (res.status === 401) {
    localStorage.removeItem('callahan_token')
    window.dispatchEvent(new Event('callahan-unauthorized'))
    throw new Error('Not authenticated')
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    const err = new Error(body.error ?? `Request failed (${res.status})`)
    // Lets a page tell "not there" from "something broke" without parsing the message.
    err.status = res.status
    throw err
  }

  if (res.status === 204) return null
  return res.json()
}

export function login(username, password) {
  return apiFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  })
}

export function getExercises() {
  return apiFetch('/api/exercises')
}

export function getExerciseHistory(exerciseId, limit = 10, offset = 0) {
  return apiFetch(`/api/exercises/${exerciseId}/history?limit=${limit}&offset=${offset}`)
}

// The sets to prefill an exercise added mid-workout with: from the latest
// session of the same template (templateId null: the latest custom session)
// that logged it, else from the latest of any kind.
export function getPrefillSets(exerciseId, templateId) {
  const prefer = templateId == null ? 'preferCustom=true' : `preferTemplateId=${templateId}`
  return apiFetch(`/api/exercises/${exerciseId}/history?limit=1&offset=0&${prefer}`)
    .then((page) => page.entries[0]?.sets ?? [])
}

export function getPickableExercises() {
  return apiFetch('/api/exercises/pickable')
}

// Category is required by the API (it's an enum, not free text) - see
// ExerciseCategory in the backend for the accepted values.
export function createExercise({ name, category }) {
  return apiFetch('/api/exercises', {
    method: 'POST',
    body: JSON.stringify({ name, category }),
  })
}

export function getExerciseStats(exerciseId) {
  return apiFetch(`/api/exercises/${exerciseId}/stats`)
}

export function getExerciseCues(exerciseId) {
  return apiFetch(`/api/exercises/${exerciseId}/cues`)
}

export function updateCue(workoutTemplateExerciseId, cue) {
  return apiFetch(`/api/workouttemplates/exercises/${workoutTemplateExerciseId}/cue`, {
    method: 'PUT',
    body: JSON.stringify({ cue }),
  })
}

export function updateRestSeconds(workoutTemplateExerciseId, restSeconds) {
  return apiFetch(`/api/workouttemplates/exercises/${workoutTemplateExerciseId}/rest-seconds`, {
    method: 'PUT',
    body: JSON.stringify({ restSeconds }),
  })
}

// Persists the whole superset group's rest duration — call with the group's
// first slot's id, since that's the only one the backend reads back.
export function updateSupersetRestSeconds(workoutTemplateExerciseId, supersetRestSeconds) {
  return apiFetch(`/api/workouttemplates/exercises/${workoutTemplateExerciseId}/superset-rest-seconds`, {
    method: 'PUT',
    body: JSON.stringify({ supersetRestSeconds }),
  })
}

// Rewrites a template's whole slot order + superset links, as arranged in the
// active workout's Rearrange mode. `items` is one entry per template-backed
// exercise: { workoutTemplateExerciseId, exerciseOrder, supersetWithNext }.
export function updateTemplateLayout(templateId, items) {
  return apiFetch(`/api/workouttemplates/${templateId}/layout`, {
    method: 'PUT',
    body: JSON.stringify({ items }),
  })
}

export function updateExerciseAssisted(exerciseId, isAssisted) {
  return apiFetch(`/api/exercises/${exerciseId}/assisted`, {
    method: 'PUT',
    body: JSON.stringify({ isAssisted }),
  })
}

export function updateExerciseTimeBased(exerciseId, isTimeBased, isPerSide, perSideDelaySeconds = 8) {
  return apiFetch(`/api/exercises/${exerciseId}/time-based`, {
    method: 'PUT',
    body: JSON.stringify({ isTimeBased, isPerSide, perSideDelaySeconds }),
  })
}

export function updateExerciseBodyweight(exerciseId, isBodyweight) {
  return apiFetch(`/api/exercises/${exerciseId}/bodyweight`, {
    method: 'PUT',
    body: JSON.stringify({ isBodyweight }),
  })
}

export function updateExerciseName(exerciseId, name) {
  return apiFetch(`/api/exercises/${exerciseId}/name`, {
    method: 'PUT',
    body: JSON.stringify({ name }),
  })
}

export function updateExerciseShortName(exerciseId, shortName) {
  return apiFetch(`/api/exercises/${exerciseId}/short-name`, {
    method: 'PUT',
    body: JSON.stringify({ shortName }),
  })
}

export function getWorkoutSessions({ start, end } = {}) {
  const params = new URLSearchParams()
  if (start) params.set('start', start)
  if (end) params.set('end', end)
  const query = params.toString()
  return apiFetch(`/api/workoutsessions${query ? `?${query}` : ''}`)
}

export function getMuscleBalance(startDate, endDate) {
  return apiFetch(`/api/musclegroups/balance?startDate=${startDate}&endDate=${endDate}`)
}

export function getLatestWellness() {
  return apiFetch('/api/wellness/latest')
}

export function getWellness(start, end) {
  return apiFetch(`/api/wellness?start=${start}&end=${end}`)
}

export function getWellnessInsight() {
  return apiFetch('/api/wellness/insight')
}

export function getTrends(months = 6) {
  return apiFetch(`/api/trends?months=${months}`)
}

export function getLiftTrends(months = 6) {
  return apiFetch(`/api/trends/exercises?months=${months}`)
}

export function getRunTypeTrends(months = 6) {
  return apiFetch(`/api/trends/runs?months=${months}`)
}

export function getLoadTrend(weeks = 12) {
  return apiFetch(`/api/wellness/load-trend?weeks=${weeks}`)
}

export function getSeasonStrength(months = 9) {
  return apiFetch(`/api/trends/season-strength?months=${months}`)
}

export function getUltimateDistanceTrend(months = 6) {
  return apiFetch(`/api/trends/ultimate-distance?months=${months}`)
}

export function getTaperEvents() {
  return apiFetch('/api/taper/events')
}

export function getTaperRecommendation() {
  return apiFetch('/api/taper/recommendation')
}

// Creates a real tournament with a taper attached - the same row the games
// list groups activities under. endDate is optional; omitted, the tournament
// ends the day it starts.
export function createTaperEvent({ date, endDate, name, taperDays, taperProfile }) {
  return apiFetch('/api/taper/events', {
    method: 'POST',
    body: JSON.stringify({ date, endDate: endDate || null, name: name || null, taperDays, taperProfile }),
  })
}

// Clears the taper, leaving the tournament itself (and any games grouped under
// it) in place. Deleting the tournament outright is deleteTournament.
export function deleteTaperEvent(id) {
  return apiFetch(`/api/taper/events/${id}`, { method: 'DELETE' })
}

export function getTaperCheckIns(eventId) {
  return apiFetch(`/api/taper/events/${eventId}/checkins`)
}

export function upsertTaperCheckIn(eventId, { date, energy, soreness, motivation, context }) {
  return apiFetch(`/api/taper/events/${eventId}/checkins`, {
    method: 'PUT',
    body: JSON.stringify({ date, energy, soreness, motivation, context: context || null }),
  })
}

export function getTaperConsult(eventId, question) {
  return apiFetch(`/api/taper/events/${eventId}/consult`, {
    method: 'POST',
    body: JSON.stringify({ question }),
  })
}

// The Program page renders this HTML directly. It's the program doc (authored
// as markdown, server-rendered by ProgramController) — trusted content from our
// own backend, and the CSP blocks inline script regardless.
export function getProgramContent() {
  return apiFetch('/api/program/content')
}

// The active-workout warm-up toggle's content. 404s (with a message) if the
// program doc's warm-up section can't be found — surfaced as an error in the
// toggle panel rather than hidden, so a broken sync shows up immediately.
export function getProgramWarmup() {
  return apiFetch('/api/program/warmup')
}

// The Routines page's field-session plans: sections of the program doc, looked up by
// heading. Each session's html is null when its section can't be found (the doc was
// retitled), which the page says out loud rather than showing less.
export function getFieldSessions() {
  return apiFetch('/api/program/field-sessions')
}

export function getWorkoutSession(id) {
  return apiFetch(`/api/workoutsessions/${id}`)
}

// The gym session's wrist heart-rate stream: { startEpochMs, t, hr }, or null
// (204) when the session has none - never matched to Garmin, or synced before
// the stream was stored.
export function getWorkoutSessionHeartRate(id) {
  return apiFetch(`/api/workoutsessions/${id}/heart-rate`)
}

export function createWorkoutSession(session) {
  return apiFetch('/api/workoutsessions', {
    method: 'POST',
    body: JSON.stringify(session),
  }).then(afterWrite)
}

export function updateWorkoutSessionName(id, name) {
  return apiFetch(`/api/workoutsessions/${id}/name`, {
    method: 'PUT',
    body: JSON.stringify({ name }),
  })
}

export function deleteWorkoutSession(id) {
  return apiFetch(`/api/workoutsessions/${id}`, { method: 'DELETE' }).then(afterWrite)
}

export function restoreWorkoutSession(id) {
  return apiFetch(`/api/workoutsessions/${id}/restore`, { method: 'POST' }).then(afterWrite)
}

export function getDeletedWorkoutSessions() {
  return apiFetch('/api/workoutsessions/deleted')
}

export function getPendingGarminStrength() {
  return apiFetch('/api/garmin-strength/pending')
}

export function linkPendingGarminStrength(pendingId, sessionId) {
  return apiFetch(`/api/garmin-strength/pending/${pendingId}/link/${sessionId}`, { method: 'POST' })
}

export function dismissPendingGarminStrength(pendingId) {
  return apiFetch(`/api/garmin-strength/pending/${pendingId}`, { method: 'DELETE' })
}

export function getWorkoutTemplates() {
  return apiFetch('/api/workouttemplates')
}

export function startWorkoutTemplate(id) {
  return apiFetch(`/api/workouttemplates/${id}/start`)
}

export function getWeekPlan(weekStart) {
  const q = weekStart ? `?weekStart=${weekStart}` : ''
  return apiFetch(`/api/plan${q}`)
}

export function updatePlanSlot(slotId, { weekStart, dayOfWeek = null, status = 'Auto' }) {
  return apiFetch(`/api/plan/slots/${slotId}`, {
    method: 'PUT',
    body: JSON.stringify({ weekStart, dayOfWeek, status }),
  }).then(afterWrite)
}

// Ties a Training-calendar event to a session for one week, for an event whose
// title isn't recognised. calendarUid null unlinks.
export function linkPlanSlot(slotId, { weekStart, calendarUid = null }) {
  return apiFetch(`/api/plan/slots/${slotId}/link`, {
    method: 'PUT',
    body: JSON.stringify({ weekStart, calendarUid }),
  }).then(afterWrite)
}

// Puts a session on a day and part of the day by writing to the Training calendar:
// creates its event, or moves the one it already has. timeOfDay is Morning, Arvo or
// Evening.
export function placePlanSlot(slotId, { weekStart, day, timeOfDay }) {
  return apiFetch(`/api/plan/slots/${slotId}/place`, {
    method: 'PUT',
    body: JSON.stringify({ weekStart, day, timeOfDay }),
  }).then(afterWrite)
}

// Deletes the session's event from the Training calendar.
export function removePlanSlotEvent(slotId, weekStart) {
  return apiFetch(`/api/plan/slots/${slotId}/event?weekStart=${weekStart}`, {
    method: 'DELETE',
  }).then(afterWrite)
}

export function getRoutines() {
  return apiFetch('/api/routines')
}

export function markRoutineDone(id, { date = null, notes = null } = {}) {
  return apiFetch(`/api/routines/${id}/completions`, {
    method: 'POST',
    body: JSON.stringify({ date, notes }),
  }).then(afterWrite)
}

export function undoRoutineDone(id, date) {
  return apiFetch(`/api/routines/${id}/completions/${date}`, { method: 'DELETE' }).then(afterWrite)
}

export function getFinishers() {
  return apiFetch('/api/finishers')
}

// Plate-calculator preferences (gym plate/dumbbell inventory, per-exercise bar
// weights, per-exercise equipment-type overrides). The server is the source of
// truth; the frontend keeps localStorage as a cache and rehydrates it on load.
// See plateCalc.js.
export function getPlateCalcSettings() {
  return apiFetch('/api/platecalcsettings')
}

export function putPlateCalcSetting(key, value) {
  return apiFetch(`/api/platecalcsettings/${encodeURIComponent(key)}`, {
    method: 'PUT',
    body: JSON.stringify(value),
  })
}

export function deletePlateCalcSetting(key) {
  return apiFetch(`/api/platecalcsettings/${encodeURIComponent(key)}`, { method: 'DELETE' })
}

export function subscribeToPush(subscription) {
  return apiFetch('/api/pushsubscriptions', {
    method: 'POST',
    body: JSON.stringify(subscription),
  })
}

// Temporary (2026-12-23): a diary line for every set sent to the watch, to chase
// a missing "breather" label. Native logs its own posts the same way.
function noteSlot(kind, body, request) {
  const line = `watch slot ${kind}: ${body.exerciseName} ${body.nextSetNumber}/${body.totalSets} breather=${body.breather}`
  request.then(
    () => logDiary(`${line} sent`),
    (err) => logDiary(`${line} FAILED: ${err.message}`)
  )
  return request
}

// `rest` is the page's restTimer shape. The set's strings come from the same
// helper as the Live Activity's, so the Garmin field shows exactly what it does.
export function scheduleRestTimer(durationSeconds, rest, suppressPush = false) {
  const body = {
    durationSeconds,
    ...setSlotFields(rest),
    // The watch field is glance-sized: it gets the exercise's short name when
    // one is set (the Live Activity and in-app bar keep the full name).
    exerciseName: rest.exerciseShortName ?? rest.exerciseName ?? 'Workout',
    suppressPush,
    doneLabel: rest.doneLabel ?? '',
  }
  return noteSlot('rest', body, apiFetch('/api/resttimer/schedule', { method: 'POST', body: JSON.stringify(body) }))
}

// Where the workout stands when a tick starts no rest (a non-last superset
// member), so the Garmin field can follow along between rests. `rest` is a set
// descriptor, spelled the same way scheduleRestTimer's is.
export function postRestProgress(rest) {
  const body = {
    ...setSlotFields(rest),
    exerciseName: rest.exerciseShortName ?? rest.exerciseName ?? 'Workout',
    doneLabel: rest.doneLabel ?? '',
  }
  return noteSlot('progress', body, apiFetch('/api/resttimer/progress', { method: 'POST', body: JSON.stringify(body) }))
}

// The workout is over (saved or discarded): the watch goes back to idle.
export function clearRestProgress() {
  return apiFetch('/api/resttimer/progress/clear', { method: 'POST' })
}

export function cancelRestTimer(timerId) {
  return apiFetch(`/api/resttimer/cancel/${timerId}`, { method: 'POST' })
}

export function getActivities({ start, end, type, sessionType } = {}) {
  const params = new URLSearchParams()
  if (start) params.set('start', start)
  if (end) params.set('end', end)
  if (type) params.set('type', type)
  if (sessionType) params.set('sessionType', sessionType)
  const query = params.toString()
  return apiFetch(`/api/activities${query ? `?${query}` : ''}`)
}

export function createActivity(activity) {
  return apiFetch('/api/activities', {
    method: 'POST',
    body: JSON.stringify(activity),
  }).then(afterWrite)
}

export function getActivitySessionTypes() {
  return apiFetch('/api/activitysessiontypes')
}

export function deleteActivity(id) {
  return apiFetch(`/api/activities/${id}`, { method: 'DELETE' }).then(afterWrite)
}

export function restoreActivity(id) {
  return apiFetch(`/api/activities/${id}/restore`, { method: 'POST' }).then(afterWrite)
}

export function getDeletedActivities() {
  return apiFetch('/api/activities/deleted')
}

// Replaces the whole tag set. primaryId names the primary label (null clears
// the classification); typeIds is the full set of extra labels (primaryId is
// unioned in server-side, so it need not be included here).
export function updateActivitySessionTags(id, { primaryId, typeIds }) {
  return apiFetch(`/api/activities/${id}/session-types`, {
    method: 'PUT',
    body: JSON.stringify({ primaryId, typeIds }),
  })
}

export function updateConeDistance(id, coneDistanceM) {
  return apiFetch(`/api/activities/${id}/cone-distance`, {
    method: 'PUT',
    body: JSON.stringify({ coneDistanceM }),
  })
}

export function getActivity(id) {
  return apiFetch(`/api/activities/${id}`)
}

// Pass both numbers, or both null to clear.
export function updateActivityScore(id, { finalScoreFor, finalScoreAgainst } = {}) {
  return apiFetch(`/api/activities/${id}/score`, {
    method: 'PUT',
    body: JSON.stringify({
      finalScoreFor: finalScoreFor ?? null,
      finalScoreAgainst: finalScoreAgainst ?? null,
    }),
  })
}

// Post-game reflections; blank clears them. Returns the updated activity.
export function updateActivityReflection(id, reflection) {
  return apiFetch(`/api/activities/${id}/reflection`, {
    method: 'PUT',
    body: JSON.stringify({ reflection: reflection ?? null }),
  })
}

export function getGarminNameStatus(id) {
  return apiFetch(`/api/garmin-names/${id}`)
}

// Rename the activity in Garmin by hand. Returns { name, pending }: the sync
// container pushes `pending` within seconds (or at the next sync).
export function setGarminName(id, name) {
  return apiFetch(`/api/garmin-names/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ name }),
  })
}

// "Was a warmup recorded?" for an Ultimate game: true, false, or null (don't
// know). The server reclassifies the game and returns the updated activity.
export function updateWarmupRecorded(id, warmupRecorded) {
  return apiFetch(`/api/activities/${id}/warmup`, {
    method: 'PUT',
    body: JSON.stringify({ warmupRecorded }),
  })
}

// Returns null (204) for anything that isn't a classified Ultimate Game with
// a decodable GPS track — never throws for that case, only for a real
// network/auth failure.
export function getActivityFieldTimeline(id) {
  return apiFetch(`/api/activities/${id}/field-timeline`)
}

export function updateActivityTournament(id, tournamentId) {
  return apiFetch(`/api/activities/${id}/tournament`, {
    method: 'PUT',
    body: JSON.stringify({ tournamentId }),
  })
}

// Who a game was against. The server queues the game's Garmin name from it
// and the tournament, and returns the updated activity.
export function setActivityOpponent(id, opponent) {
  return apiFetch(`/api/activities/${id}/opponent`, {
    method: 'PUT',
    body: JSON.stringify({ opponent }),
  })
}

export function getTournaments() {
  return apiFetch('/api/tournaments')
}

// taperProfile: 'Regionals', 'Nationals' or 'None'. With a profile and no
// taperDays the server uses that profile's v4 length (5 or 14 days).
export function createTournament({ name, startDate, endDate, seasonId, taperDays, taperProfile }) {
  return apiFetch('/api/tournaments', {
    method: 'POST',
    body: JSON.stringify({
      name,
      startDate,
      endDate,
      seasonId: seasonId ?? null,
      // null means "not a taper target" - the normal state for a tournament
      // added here rather than from the taper page.
      taperDays: taperDays ?? null,
      taperProfile: taperProfile ?? 'None',
    }),
  })
}

export function updateTournament(id, { name, startDate, endDate, seasonId, taperDays, taperProfile }) {
  return apiFetch(`/api/tournaments/${id}`, {
    method: 'PUT',
    body: JSON.stringify({
      name,
      startDate,
      endDate,
      seasonId: seasonId ?? null,
      taperDays: taperDays ?? null,
      taperProfile: taperProfile ?? 'None',
    }),
  })
}

export function deleteTournament(id) {
  return apiFetch(`/api/tournaments/${id}`, { method: 'DELETE' })
}

export function attachTournamentGames(id) {
  return apiFetch(`/api/tournaments/${id}/attach-games`, { method: 'POST' })
}

export function getSeasons() {
  return apiFetch('/api/seasons')
}

export function createSeason({ name, startDate, endDate, targetTournamentId, clubName }) {
  return apiFetch('/api/seasons', {
    method: 'POST',
    body: JSON.stringify({ name, startDate, endDate, targetTournamentId: targetTournamentId ?? null, clubName: clubName ?? null }),
  })
}

export function updateSeason(id, { name, startDate, endDate, targetTournamentId, clubName }) {
  return apiFetch(`/api/seasons/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ name, startDate, endDate, targetTournamentId: targetTournamentId ?? null, clubName: clubName ?? null }),
  })
}

export function deleteSeason(id) {
  return apiFetch(`/api/seasons/${id}`, { method: 'DELETE' })
}

export function attachSeasonTournaments(id) {
  return apiFetch(`/api/seasons/${id}/attach-tournaments`, { method: 'POST' })
}

export function getMonthlyReports() {
  return apiFetch('/api/MonthlyReports')
}

export function getMonthlyReport(year, month) {
  return apiFetch(`/api/MonthlyReports/${year}/${month}`)
}

export function markMonthlyReportViewed(year, month) {
  return apiFetch(`/api/MonthlyReports/${year}/${month}/viewed`, { method: 'POST' })
}

// Kicks off an on-demand Garmin pull (activities, plus wellness when asked).
// Resolves with the trigger's summary { ok, wellness, durationMs, log[] };
// rejects with a readable message on 409 (already running) or 502 (not set
// up / unreachable / the sync itself failed).
// Activities and the last few days of sleep/HRV/readiness, so a morning press
// also picks up last night's wellness rather than waiting for the noon cron.
export function syncGarmin() {
  return apiFetch('/api/sync/garmin?wellness=true', { method: 'POST' }).then(afterWrite)
}

// Usage tracking. Deliberately does not go through apiFetch: a fire-and-forget
// telemetry POST should never surface an error, and must not trip apiFetch's
// 401 handling, which clears the token and logs the athlete out. keepalive so a
// flush started on page-hide still completes.
export function recordUsage(events) {
  const token = localStorage.getItem('callahan_token')
  if (!token || events.length === 0) return
  try {
    fetch(`${API_BASE}/api/usage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ events }),
      keepalive: true,
    }).catch(() => {})
  } catch {
    // Never let measurement break the thing being measured.
  }
}

// The zone the server computes "today" in (see TimeZoneController). Follows the
// user while travelling.
export function getTimeZone() {
  return apiFetch('/api/timezone')
}

export function setTimeZone(zone) {
  return apiFetch('/api/timezone', { method: 'PUT', body: JSON.stringify({ zone }) })
}

// Expiry state of the Garmin watch app's baked-in token (see WatchTokenStore).
export function getWatchTokenStatus() {
  return apiFetch('/api/watch-token')
}

// Starts the watch-token rebuild thread on the MacBook (link arrives in Telegram).
export function startWatchRebuild() {
  return apiFetch('/api/watch-token/rebuild', { method: 'POST' })
}

// The block of the program the athlete is in: "InSeason" (Gym A/B) or "NoClub" (Gym 1/2/3).
// Decides which gym templates the picker offers.
// The next program review or test day from the Training calendar, or null.
export function getNextMilestone() {
  return apiFetch('/api/milestones/next')
}

export function getTrainingMode() {
  return apiFetch('/api/training-mode')
}

export function setTrainingMode(mode) {
  return apiFetch('/api/training-mode', { method: 'PUT', body: JSON.stringify({ mode }) })
}

// The list behind the lock-screen quotes widget. Every write reloads the widgets so
// a change is eligible at once (the widget's own refresh is only the backstop).
export function getQuotes() {
  return apiFetch('/api/quotes')
}

export function addQuotes(texts) {
  return apiFetch('/api/quotes', { method: 'POST', body: JSON.stringify({ texts }) }).then(afterWrite)
}

export function deleteQuote(id) {
  return apiFetch(`/api/quotes/${id}`, { method: 'DELETE' }).then(afterWrite)
}

export function pinQuote(id) {
  return apiFetch(`/api/quotes/${id}/pin`, { method: 'PUT' }).then(afterWrite)
}

export function unpinQuote(id) {
  return apiFetch(`/api/quotes/${id}/pin`, { method: 'DELETE' }).then(afterWrite)
}

export function restoreQuote(id) {
  return apiFetch(`/api/quotes/${id}/restore`, { method: 'POST' }).then(afterWrite)
}

// Club Training sessions with the per-session figures (distance, HR, load,
// zones, and the track-derived high-speed distance and sprint count).
export function getClubSessions() {
  return apiFetch('/api/club-sessions')
}

export function getClubSession(id) {
  return apiFetch(`/api/club-sessions/${id}`)
}

// The session's per-sample stream for the speed / HR chart: { t, spd, hr, laps },
// or null (204) when no GPS track has synced. hr is null on tracks synced
// before heart rate was kept.
export function getClubSessionStream(id) {
  return apiFetch(`/api/club-sessions/${id}/stream`)
}

export function setGameplayAnalysis(activityId, blockStartSeconds, enabled) {
  return apiFetch(`/api/club-sessions/${activityId}/analysis`, {
    method: 'PUT',
    body: JSON.stringify({ blockStartSeconds, enabled }),
  })
}

// The player's own account of what happened in one gameplay block.
export function setGameplayNotes(activityId, blockStartSeconds, notes) {
  return apiFetch(`/api/club-sessions/${activityId}/analysis/notes`, {
    method: 'PUT',
    body: JSON.stringify({ blockStartSeconds, notes }),
  })
}

// Replaces the set of flags marked checked on one gameplay block.
export function setGameplayChecked(activityId, blockStartSeconds, flags) {
  return apiFetch(`/api/club-sessions/${activityId}/analysis/checked`, {
    method: 'PUT',
    body: JSON.stringify({ blockStartSeconds, flags }),
  })
}

// Replaces what was done with each suggested press on one gameplay block:
// verdicts are { key, type, sec, from, why, verdict: 'accepted' | 'dismissed', at }.
export function setGameplaySuggestions(activityId, blockStartSeconds, verdicts) {
  return apiFetch(`/api/club-sessions/${activityId}/analysis/suggestions`, {
    method: 'PUT',
    body: JSON.stringify({ blockStartSeconds, verdicts }),
  })
}

// Replaces the hand corrections to the lap presses on one gameplay block:
// presses to add and recorded presses to drop, in seconds from the start.
export function setGameplayEdits(activityId, blockStartSeconds, add, remove) {
  return apiFetch(`/api/club-sessions/${activityId}/analysis/edits`, {
    method: 'PUT',
    body: JSON.stringify({ blockStartSeconds, add, remove }),
  })
}
