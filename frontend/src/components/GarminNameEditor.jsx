import { useEffect, useState } from 'react'
import { getGarminNameStatus, setGarminName } from '../api/client'

// The activity's name in Garmin, with a Rename control. A name typed here is
// pushed to Garmin by the sync container within seconds and from then on is
// treated like one typed in Garmin: re-tagging never overwrites it.

// While a rename waits, check every POLL_MS for up to POLL_LIMIT_MS. The push
// normally lands in seconds; past the limit it's waiting on the nightly sync.
const POLL_MS = 2000
const POLL_LIMIT_MS = 30000

export default function GarminNameEditor({ activityId, name, pending }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [shown, setShown] = useState(name ?? null)
  const [queued, setQueued] = useState(pending ?? null)
  const [stale, setStale] = useState(false)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState(null)

  useEffect(() => {
    if (!queued) return undefined
    setStale(false)
    const started = Date.now()
    let cancelled = false
    const timer = setInterval(async () => {
      if (Date.now() - started > POLL_LIMIT_MS) {
        clearInterval(timer)
        if (!cancelled) setStale(true)
        return
      }
      try {
        const s = await getGarminNameStatus(activityId)
        if (cancelled || s.pending) return
        clearInterval(timer)
        setShown(s.name ?? null)
        setQueued(null)
      } catch {
        // A failed check just waits for the next tick.
      }
    }, POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [queued, activityId])

  function open() {
    setValue(queued ?? shown ?? '')
    setErr(null)
    setEditing(true)
  }

  async function save(e) {
    e.preventDefault()
    const trimmed = value.trim()
    if (!trimmed) {
      setErr('Enter a name.')
      return
    }
    setSaving(true)
    setErr(null)
    try {
      const res = await setGarminName(activityId, trimmed)
      setQueued(res.pending ?? null)
      setEditing(false)
    } catch (e2) {
      setErr(e2.message)
    } finally {
      setSaving(false)
    }
  }

  if (editing) {
    return (
      <form className="garmin-name-row" onSubmit={save}>
        <input
          type="text"
          className="garmin-name-input"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label="Name in Garmin"
          maxLength={80}
          autoFocus
        />
        <button type="submit" className="activity-classify-btn" disabled={saving}>Save</button>
        <button type="button" className="activity-classify-btn" onClick={() => setEditing(false)} disabled={saving}>Cancel</button>
        {err && <span className="error">{err}</span>}
      </form>
    )
  }

  return (
    <div className="garmin-name-row">
      <span className="garmin-name-label">Garmin</span>
      <span className="garmin-name-value">{queued ?? shown ?? '—'}</span>
      {queued && <span className="garmin-name-pending">{stale ? 'queued for tonight’s sync' : 'sending…'}</span>}
      <button type="button" className="activity-classify-btn" onClick={open}>Rename</button>
    </div>
  )
}
