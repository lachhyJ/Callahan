import { useEffect, useState } from 'react'
import { getWatchState } from './watchLink'

// Polled: "the watch app went quiet" is something that does not happen, so there
// is no event for it.
const POLL_MS = 3000

export function useWatchState() {
  const [state, setState] = useState(null)
  useEffect(() => {
    let live = true
    const read = () => getWatchState().then((s) => { if (live) setState(s) })
    read()
    const id = setInterval(read, POLL_MS)
    return () => { live = false; clearInterval(id) }
  }, [])
  return state
}
