import { formatClock, formatHoursMinutes } from './format'

// Centralizes per-type display text so Ultimate (no distance) never renders
// a "0 km" or otherwise distance-shaped placeholder alongside a real run.
// Split into a title and detail parts for layouts that stack them (the
// day-sheet cards); activityLabel joins them into the one-line form.
export function activityParts(activity) {
  if (activity.type === 'Running') {
    const label = activity.activitySessionTypeName ?? 'Run'
    return { title: label, meta: [`${activity.distanceKm} km in ${formatClock(activity.durationSeconds)}`] }
  }
  if (activity.type === 'Ultimate') {
    // "1h 50min", not "110:28": a run's mm:ss is a race-time convention, but a
    // field session reads as a length of time, as on the club-session page.
    const length = formatHoursMinutes(activity.durationSeconds)
    // Garmin's auto-title for the sport is "<City> Ultimate Disc" (e.g.
    // "Melbourne Ultimate Disc") - not a name Lachlan chose, so treat it as
    // unnamed. A title he set himself is kept as-is.
    let name = activity.notes?.trim() || 'Ultimate'
    if (/ultimate disc$/i.test(name)) name = 'Ultimate'
    const category = activity.activitySessionTypeName
    if (!category) return { title: name, meta: [length] }
    // Don't render "Pod · Pod" when the Garmin event was named the same as the
    // category we assigned.
    if (name.toLowerCase() === category.toLowerCase()) return { title: category, meta: [length] }
    return { title: name, meta: [category, length] }
  }
  return { title: activity.type, meta: [formatClock(activity.durationSeconds)] }
}

export function activityLabel(activity) {
  const { title, meta } = activityParts(activity)
  return [title, ...meta].join(' · ')
}

// A one-glance teaser for the live-play data behind the game-detail link -
// cheap enough to compute inline that the feature doesn't stay hidden behind
// a tap. Null (never "0 pts") whenever the fields aren't there, so it stays
// blank for pre-backfill or unclassified games. Shared by ActivitySessionRow
// (History/Dashboard) and GameRow (games + tournament lists) - one definition
// for the "14 pts · 24% live play" string. "Live play" is on-field time
// inside a detected point, as opposed to waiting on the line between points;
// see backend/decisions "the active-play figure".
export function livePlayTeaser(activity) {
  if (activity.type !== 'Ultimate' || activity.pointsPlayed == null) return null
  const pts = `${activity.pointsPlayed} pt${activity.pointsPlayed === 1 ? '' : 's'}`
  if (activity.livePlaySeconds == null) return pts
  const total = activity.onFieldSeconds + activity.offFieldSeconds + (activity.mixedSeconds ?? 0)
  if (!total) return pts
  const livePct = Math.round((activity.livePlaySeconds / total) * 100)
  return `${pts} · ${livePct}% live play`
}
