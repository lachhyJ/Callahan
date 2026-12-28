import { useEffect, useState } from 'react'
import { noteBreatherSeconds } from './restActivity'

// Manual "quick breather" (e.g. between legs on split squats): cycles on tap.
const BREATHER_OPTIONS = [10, 20, 30]

export function useBreatherSeconds() {
  const [breatherSeconds, setBreatherSeconds] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('breatherSeconds'))
      return BREATHER_OPTIONS.includes(saved) ? saved : 20
    } catch {
      return 20
    }
  })

  function cycleBreather() {
    const next = BREATHER_OPTIONS[(BREATHER_OPTIONS.indexOf(breatherSeconds) + 1) % BREATHER_OPTIONS.length]
    setBreatherSeconds(next)
    try {
      localStorage.setItem('breatherSeconds', String(next))
    } catch {
      // Preference only; losing it just resets to 20s.
    }
  }

  // Native answers the watch's breather request on its own, so it keeps its own copy.
  useEffect(() => { noteBreatherSeconds(breatherSeconds) }, [breatherSeconds])

  return [breatherSeconds, cycleBreather]
}
