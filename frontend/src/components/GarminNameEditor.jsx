import { useState } from 'react'
import { setGarminName } from '../api/client'

// The activity's name in Garmin, with a Rename control. A name typed here is
// pushed to Garmin by the sync container within seconds and from then on is
// treated like one typed in Garmin: re-tagging never overwrites it.
export default function GarminNameEditor({ activityId, name, pending }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [queued, setQueued] = useState(pending ?? null)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState(null)

  function open() {
    setValue(queued ?? name ?? '')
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
      <span className="garmin-name-value">{queued ?? name ?? '—'}</span>
      {queued && <span className="garmin-name-pending">sending…</span>}
      <button type="button" className="activity-classify-btn" onClick={open}>Rename</button>
    </div>
  )
}
