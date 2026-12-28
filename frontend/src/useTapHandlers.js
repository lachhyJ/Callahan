import { useRef } from 'react'
import { noteTapHandledByPointer, consumeClickAfterPointerTap } from './activeWorkout'

// A press that travels further than this between down and up is a drag, not a tap.
const TAP_SLOP_PX = 10
// How long a finger must rest on a set number before it counts as a hold.
const LONG_PRESS_MS = 450

// Event handlers for buttons that a fast or shaky thumb must not lose or double.
export function useTapHandlers() {
  // Tick button press in flight, and when a pointer-handled tick last fired, so
  // the click that follows it can be dropped (see pointerTapHandlers).
  const tickPressRef = useRef(null)
  const tickPointerHandledRef = useRef({})
  const longPressRef = useRef({ timer: null, x: 0, y: 0, fired: { key: null, at: 0 } })

  // The tick button toggles on pointer-up rather than waiting for the click the
  // browser synthesises. On the phone a fast run of ticks lost the second tap
  // outright (no click, and iOS raised text-selection handles as if it were a
  // double-tap on a word), so the log showed set 1 then set 3 with nothing
  // between. Pointer events fire for every touch regardless of that gesture
  // handling. A press that moves (a scroll starting on the button) fires
  // pointercancel or travels more than TAP_SLOP_PX and does nothing. The click
  // that follows a handled tap is dropped (counted per button, because iOS can
  // deliver it after later taps); a click with no pointer events before it
  // (keyboard, assistive tech) still toggles.
  function pointerTapHandlers(key, action) {
    return {
      onPointerDown: (e) => {
        tickPressRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY, key }
      },
      onPointerUp: (e) => {
        const press = tickPressRef.current
        tickPressRef.current = null
        if (!press || press.key !== key || press.id !== e.pointerId) return
        if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > TAP_SLOP_PX) return
        noteTapHandledByPointer(tickPointerHandledRef.current, key, Date.now())
        action()
      },
      onPointerCancel: () => {
        tickPressRef.current = null
      },
      // Cancelling touchend stops iOS synthesising a click for the touch at all.
      // Even with the per-button dedupe above, a late click for the previous tap
      // kept surfacing 3-7ms after the next tap's pointer-up and ticking its
      // button again (2026-10-07, worst when un-ticking a run of sets). The
      // pointer handlers own touch taps; clicks are left for keyboard and mouse.
      onTouchEnd: (e) => {
        if (e.cancelable) e.preventDefault()
      },
      onClick: () => {
        if (consumeClickAfterPointerTap(tickPointerHandledRef.current, key, Date.now())) return
        action()
      },
    }
  }

  // A press that travels (a scroll starting on the button) cancels the timer, and
  // the click that follows a long press is swallowed.
  function longPressHandlers(key, { onHold, onTap }) {
    const lp = longPressRef.current
    const cancel = () => {
      clearTimeout(lp.timer)
      lp.timer = null
    }
    return {
      onPointerDown: (e) => {
        cancel()
        lp.x = e.clientX
        lp.y = e.clientY
        lp.timer = setTimeout(() => {
          lp.timer = null
          lp.fired = { key, at: Date.now() }
          onHold()
        }, LONG_PRESS_MS)
      },
      onPointerMove: (e) => {
        if (lp.timer && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > TAP_SLOP_PX) cancel()
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onPointerLeave: cancel,
      onContextMenu: (e) => e.preventDefault(),
      onClick: () => {
        if (lp.fired.key === key && Date.now() - lp.fired.at < 800) {
          lp.fired = { key: null, at: 0 }
          return
        }
        onTap()
      },
    }
  }

  return { pointerTapHandlers, longPressHandlers }
}
