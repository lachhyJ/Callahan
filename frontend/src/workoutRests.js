import { cancelRestTimer, clearRestProgress, scheduleRestTimer } from './api/client'

// Which workout a rest was booked for, so a server reply that arrives after that
// workout ended can be told from a live one. Kept here rather than in the hook:
// a reply can outlive the page, and leaving a workout and coming back has to find
// the same one.
let current = null

export function openWorkout() {
  if (!current || current.state === 'ended') current = { state: 'running', run: 0, resendSlot: null }
  return current
}

// Finish or Discard pressed. A save can still fail, so this is not the end yet.
export function beginEnding(workout) {
  workout.state = 'ending'
}

// The save failed and the workout carries on. A new run, because the caller books
// the running rest afresh: a reply still due from before would be a second timer.
export function resumeWorkout(workout) {
  workout.state = 'running'
  workout.run += 1
}

export function endWorkout(workout) {
  workout.state = 'ended'
}

// Books a rest on the server and returns its timer id, or null if the workout
// stopped wanting it before the reply came. Scheduling makes the server forget
// that the workout ended, so a late one is cancelled and the end sent again,
// unless another workout has opened since: that one sends its set again instead.
export async function bookRest(workout, seconds, rest, suppressPush) {
  const { run } = workout
  const { timerId } = await scheduleRestTimer(seconds, rest, suppressPush)
  if (workout.state === 'running' && workout.run === run) return timerId

  cancelRestTimer(timerId).catch(() => {})
  if (workout.state === 'ended') {
    if (current === workout) clearRestProgress().catch(() => {})
    else current.resendSlot?.()
  }
  return null
}
