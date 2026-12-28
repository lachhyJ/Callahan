import { cancelRestTimer, clearRestProgress } from './api/client'
import { clearActiveWorkout, loadActiveWorkout } from './activeWorkout'
import { cancelScheduledBeep } from './audio'
import { endWorkoutActivity } from './restActivity'
import { clearRestTimer, loadRestTimer } from './restTimer'
import { beginEnding, endWorkout, openWorkout } from './workoutRests'

// Drops an unfinished workout from this device, from any page: the saved sets, its
// rest and beep, the lock screen card and the watch's set. Call it while still
// logged in, as it tells the server too. Does nothing when no workout is open.
export function abandonWorkout() {
  if (!loadActiveWorkout()) return
  const workout = openWorkout()
  beginEnding(workout)
  const timerId = loadRestTimer()?.timerId
  if (timerId) cancelRestTimer(timerId).catch(() => {})
  clearRestTimer()
  cancelScheduledBeep({ caller: 'abandonWorkout' })
  clearActiveWorkout()
  endWorkoutActivity()
  endWorkout(workout)
  clearRestProgress().catch(() => {})
}
