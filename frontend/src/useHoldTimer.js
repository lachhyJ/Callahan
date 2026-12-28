import { useEffect, useRef, useState } from 'react'
import { advanceHold, findHoldRow, holdBeepTimes, restDescriptorAfterSet, suppressesRest } from './activeWorkout'
import { cancelHoldBeeps, playBeepNow, scheduleHoldBeeps, unlockAudio } from './audio'
import { tapSetComplete } from './haptics'

// The countdown on a timed set. `armRestAfterSet` starts the rest that follows it,
// and `now` is the page's one second tick.
export function useHoldTimer({ exercises, setExercises, now, armRestAfterSet }) {
  // A running hold countdown for one time-based set:
  // { id, endsAt, side, targetSeconds }, the id marking its row (findHoldRow), so
  // it follows the set when rows move. Only one at a time — the
  // 1s `now` tick already running drives the display, and a dedicated effect
  // below re-prompts for side two / records the set when it hits zero.
  const [holdTimer, setHoldTimer] = useState(null)

  // True once native has taken the running hold's beeps (scheduleHoldBeeps), so
  // the tick below must not sound them a second time. Stays false on the web and
  // on a native build without the method, where the tick beeps as it always did.
  const nativeHoldBeepsRef = useRef(false)

  // A hold left running when the page unmounts would keep beeping from native.
  useEffect(() => () => { if (nativeHoldBeepsRef.current) cancelHoldBeeps() }, [])

  // Kick off the inline countdown for a time-based set. The hold length comes
  // from the set's own field (pre-filled from last time / the program).
  function startHold(exIdx, setIdx) {
    const ex = exercises[exIdx]
    const seconds = Number(ex.sets[setIdx].durationSeconds) || Number(ex.targetDurationSeconds) || 0
    if (!(seconds > 0)) return
    unlockAudio()
    const startedAt = Date.now()
    const delaySeconds = Math.max(0, Math.round(Number(ex.perSideDelaySeconds) || 0))
    setExercises((prev) => prev.map((e, i) => (i !== exIdx
      ? e
      : { ...e, sets: e.sets.map((s, j) => (j === setIdx ? { ...s, holdId: startedAt } : s)) })))
    setHoldTimer({
      id: startedAt,
      endsAt: startedAt + seconds * 1000,
      phase: 'hold',
      side: 1,
      targetSeconds: seconds,
      delaySeconds,
    })
    // Hand native every beep up front: the countdown below runs in the webview,
    // which iOS suspends the moment the phone locks, so on its own a locked hold
    // stayed silent until you reopened the app.
    nativeHoldBeepsRef.current = false
    scheduleHoldBeeps(holdBeepTimes(startedAt, seconds, { isPerSide: !!ex.isPerSide, delaySeconds }),
      { restSeconds: restAfterHold(exIdx, setIdx) })
      .then((took) => { nativeHoldBeepsRef.current = took })
  }

  // Seconds of rest this hold's set starts once ticked — 0 when it starts none
  // (a non-last superset member). Mirrors armRestAfterSet so native can start the
  // same rest at the last beep while the phone is locked.
  function restAfterHold(exIdx, setIdx) {
    const after = exercises.map((ex, i) =>
      i !== exIdx ? ex : { ...ex, sets: ex.sets.map((s, j) => (j !== setIdx ? s : { ...s, completed: true })) }
    )
    if (suppressesRest(after, exIdx, setIdx)) return 0
    return restDescriptorAfterSet(after, exIdx, setIdx).restSeconds || 90
  }

  // Stopping a hold early (Stop, or ticking the set by hand): drop the beeps
  // native still has queued. A hold that runs out goes through finishHold, which
  // leaves its last beep alone.
  function stopHold() {
    setHoldTimer(null)
    if (nativeHoldBeepsRef.current) {
      nativeHoldBeepsRef.current = false
      cancelHoldBeeps()
    }
  }

  // Record the hold and mark the set done, then start the rest — same path a
  // manual tick takes.
  function finishHold(exIdx, setIdx, seconds, dueAt) {
    setHoldTimer(null)
    const updatedExercises = exercises.map((ex, i) =>
      i !== exIdx
        ? ex
        : {
            ...ex,
            sets: ex.sets.map((s, j) =>
              j !== setIdx ? s : { ...s, durationSeconds: String(seconds), completed: true, completedAt: new Date(dueAt ?? Date.now()).toISOString() }
            ),
          }
    )
    setExercises(updatedExercises)
    tapSetComplete()
    // The rest runs from when the hold was due to end, not from this call: with
    // the phone locked, native started that rest at the last beep.
    armRestAfterSet(updatedExercises, exIdx, setIdx, { restStartedAt: dueAt })
  }

  // Drives the hold countdown off the same 1s `now` tick as the rest timer.
  // On a per-side exercise side one ends with a beep, then a `gap` phase of
  // `delaySeconds` (set per exercise on its info page) counts down before side
  // two auto-starts with a second beep. `delaySeconds === 0` collapses the gap
  // to a single beep. The webview can't raise a reliable modal, so the beeps
  // are the whole prompt; one DurationSeconds value is recorded, per side.
  useEffect(() => {
    if (!holdTimer) return
    const row = findHoldRow(exercises, holdTimer.id)
    if (!row) {
      stopHold()
      return
    }
    const step = advanceHold(holdTimer, exercises[row.exIdx], now.getTime())
    if (!step) return
    if (step.beep && !nativeHoldBeepsRef.current) playBeepNow()
    if (step.type === 'advance') {
      setHoldTimer((h) => (h ? { ...h, ...step.holdTimer } : h))
    } else {
      finishHold(row.exIdx, row.setIdx, step.seconds, holdTimer.endsAt)
    }
    // `exercises` is listed so a hold whose row is removed stops at once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holdTimer, now, exercises])

  return { holdTimer, startHold, stopHold }
}
