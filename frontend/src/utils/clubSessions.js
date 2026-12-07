// Display helpers for the club-session list and page.

export const ZONE_LABELS = ['Zone 1', 'Zone 2', 'Zone 3', 'Zone 4', 'Zone 5']

// Mirrors ClubSessionsController.CountFrom: sessions before this aren't listed.
export const CLUB_SESSIONS_FROM = '2026-11-18'

// Whether /api/club-sessions has this activity: Ultimate, tagged Club Training as
// primary or extra, and on or after the count start. Anything else links to the
// plain activity page, so an older club session never lands on a not-found.
export function isListedClubSession(activity) {
  if (activity.type !== 'Ultimate' || !activity.date || activity.date < CLUB_SESSIONS_FROM) return false
  return activity.activitySessionTypeName === 'Club Training'
    || (activity.sessionTypes ?? []).some((t) => t.name === 'Club Training')
}

// Figures shown side by side, in list order. Each returns a display string or
// null (rendered as a dash) so a session with no track or no HR still lines up.
export const CLUB_COLUMNS = [
  { key: 'km', label: 'km', value: (s) => (s.distanceKm == null ? null : Number(s.distanceKm).toFixed(1)) },
  { key: 'hr', label: 'Avg HR', value: (s) => s.avgHeartRate },
  { key: 'load', label: 'Load', value: (s) => (s.trainingLoad == null ? null : Math.round(s.trainingLoad)) },
  { key: 'sprints', label: 'Efforts', value: (s) => s.sprintCount },
]

// Share of the recording spent moving, 0-100, or null without both figures.
export function movingPct(s) {
  if (s.movingSeconds == null || !s.durationSeconds) return null
  return (s.movingSeconds / s.durationSeconds) * 100
}

// Garmin's intensity-minute total counts each vigorous minute twice.
export function intensityMinutes(s) {
  if (s.moderateIntensityMinutes == null || s.vigorousIntensityMinutes == null) return null
  return s.moderateIntensityMinutes + 2 * s.vigorousIntensityMinutes
}

// Share of the whole session in each zone, for the zone bar. Null when Garmin
// gave no zones. Garmin doesn't report time below zone 1, so that is the
// session length minus the zone total, shown as its own leading segment;
// without it a 2h session with 87 min in zones drew as 100% zoned. Falls back
// to the zone total when the duration is missing or shorter than it.
export const BELOW_ZONES_LABEL = 'Below zone 1'

export function zoneShares(zoneSeconds, durationSeconds) {
  if (!zoneSeconds) return null
  const zoned = zoneSeconds.reduce((a, b) => a + b, 0)
  if (!zoned) return null
  const below = Math.max(0, (durationSeconds ?? 0) - zoned)
  const total = zoned + below
  const parts = [
    { label: BELOW_ZONES_LABEL, zone: 0, sec: below },
    ...zoneSeconds.map((sec, i) => ({ label: ZONE_LABELS[i], zone: i + 1, sec })),
  ]
  return parts
    .filter((p) => p.zone !== 0 || p.sec > 0)
    .map((p) => ({ ...p, pct: (p.sec / total) * 100 }))
}

// Weekday name ("Sunday") of a YYYY-MM-DD date, parsed as a local calendar date.
const weekdayOf = (date) => new Date(`${String(date).slice(0, 10)}T00:00:00`)
  .toLocaleDateString('en-AU', { weekday: 'long' })

// How a figure compares with the mean of the other sessions on the same weekday
// that have it: { pct, n, day } with pct a signed whole-number percent, n the
// number of sessions behind the mean and day the weekday name, or null with
// fewer than MIN_COMPARE others. Same weekday only: Wednesday slots run 2 h and
// Sunday slots 2.5-3 h, so totals like distance and load aren't comparable
// across them. Used on the detail page so a number reads as "above or below my
// usual" rather than as a bare absolute. The floor is 3: rough, but the label names the count, and 4 per weekday
// left every session with no comparison.
export const MIN_COMPARE = 3

export function versusUsual(sessions, current, pick) {
  const day = weekdayOf(current.date)
  const others = sessions
    .filter((s) => s.id !== current.id && weekdayOf(s.date) === day)
    .map(pick).filter((v) => v != null)
  const mine = pick(current)
  if (mine == null || others.length < MIN_COMPARE) return null
  const mean = others.reduce((a, b) => a + Number(b), 0) / others.length
  if (!mean) return null
  return { pct: Math.round(((Number(mine) - mean) / mean) * 100), n: others.length, day }
}

// "+38%", "−38%" (a real minus sign) or "about the same" for a rounded 0.
export function formatVersus({ pct, n, day }) {
  const avg = `avg of ${n} ${day}${n === 1 ? '' : 's'}`
  if (pct === 0) return `Same as ${avg}`
  return `${pct > 0 ? '+' : '\u2212'}${Math.abs(pct)}% vs ${avg}`
}
