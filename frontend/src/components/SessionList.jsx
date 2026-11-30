import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useActivityClassification } from '../hooks/useActivityClassification'
import ActivitySessionRow from './ActivitySessionRow'
import { workoutLabel } from '../utils/workoutLabel'
import { formatTimeOfDay } from '../dateUtils'

// Compact preview, deliberately lighter than History's full log entries —
// used anywhere someone's just checking "what did I do that day/week"
// (the day-detail sheet). Runs and
// Ultimate activities are classifiable here too, via the same picker as
// History, so this doesn't become a second, weaker place to see an activity
// that can't actually be tagged.
// Start time as epoch ms, or null. Activities carry Garmin's wall-clock
// StartTimeLocal (no zone suffix, so it parses as device-local); workouts
// carry StartedAt. Comparing absolute times keeps a 00:30 session, which
// trainingDayIso files under the previous day, at the end of that day.
function startMs(value) {
  if (!value) return null
  const ms = new Date(value).getTime()
  return Number.isNaN(ms) ? null : ms
}

// One list, earliest first, so the sheet reads as the day did. Items with no
// start time (manual entries) keep their API order after the timed ones.
export function inDayOrder(workouts, runs) {
  const items = [
    ...workouts.map((w) => ({ kind: 'w', item: w, at: startMs(w.startedAt) })),
    ...runs.map((r) => ({ kind: 'r', item: r, at: startMs(r.startTimeLocal) })),
  ]
  return items
    .map((x, i) => ({ ...x, i }))
    .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || a.i - b.i)
}

export default function SessionList({ workouts, runs, onLinkClick }) {
  const [overrides, setOverrides] = useState({})
  const { sessionTypes, openPickerId, togglePicker, saveSessionTags, setConeDistance } = useActivityClassification(
    (updated) => setOverrides((current) => ({ ...current, [updated.id]: updated }))
  )

  return (
    <>
      {inDayOrder(workouts, runs).map(({ kind, item }) => {
        if (kind === 'w') {
          const w = item
          return (
            <Link key={`w-${w.id}`} to={`/sessions/${w.id}`} className="session-link" onClick={onLinkClick}>
              {w.startedAt && `${formatTimeOfDay(w.startedAt)} · `}{workoutLabel(w)} · {w.setCount} set{w.setCount === 1 ? '' : 's'}
            </Link>
          )
        }
        const r = item
        const activity = overrides[r.id] ?? r
        return (
          <ActivitySessionRow
            key={`r-${r.id}`}
            activity={activity}
            sessionTypes={sessionTypes}
            openPickerId={openPickerId}
            onTogglePicker={togglePicker}
            onSave={saveSessionTags}
            onConeDistanceChange={setConeDistance}
          />
        )
      })}
    </>
  )
}
