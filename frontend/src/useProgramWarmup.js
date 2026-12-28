import { useState } from 'react'
import DOMPurify from 'dompurify'
import { getProgramWarmup } from './api/client'

// The warm-up toggle on the workout page. `warmup` is null until fetched, then
// { html }, or { error } when the program doc's warm-up section couldn't be found.
// Fetched on the first open only, not on every toggle.
export function useProgramWarmup() {
  const [open, setOpen] = useState(false)
  const [warmup, setWarmup] = useState(null)

  function toggle() {
    const next = !open
    setOpen(next)
    if (next && warmup === null) {
      getProgramWarmup()
        .then((res) => setWarmup({ html: DOMPurify.sanitize(res.html) }))
        .catch((err) => setWarmup({ error: err.message }))
    }
  }

  return { open, warmup, toggle }
}
