import { useEffect, useState } from 'react'
import { WatchIcon } from '../icons'

const LABELS = {
  live: 'Watch live',
  closed: 'Watch app not open in Gym',
  off: 'Watch not connected',
}
const SHOWN_MS = 2500

// The watch link as an icon; a tap says it in words. Nothing where there is no
// watch to speak of.
export default function WatchStatus({ state }) {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!shown) return undefined
    const id = setTimeout(() => setShown(false), SHOWN_MS)
    return () => clearTimeout(id)
  }, [shown])

  if (!state) return null
  return (
    <button
      type="button"
      className={`watch-status watch-status-${state}`}
      aria-label={LABELS[state]}
      onClick={() => setShown((s) => !s)}
    >
      <WatchIcon state={state} />
      {shown && <span className="watch-status-label" role="status">{LABELS[state]}</span>}
    </button>
  )
}
