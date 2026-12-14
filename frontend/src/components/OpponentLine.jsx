import { useState } from 'react'
import { setActivityOpponent } from '../api/client'

// Who a game was against. Saving also queues the game's Garmin name
// ("<tournament> vs <opponent>") on the server, so the Garmin line above
// updates on its own once the push lands.
export default function OpponentLine({ activity, onSaved }) {
  const [value, setValue] = useState(activity.opponent ?? '')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState(null)
  const dirty = value.trim() !== (activity.opponent ?? '')

  async function save(e) {
    e.preventDefault()
    setSaving(true)
    setErr(null)
    try {
      onSaved(await setActivityOpponent(activity.id, value.trim() || null))
    } catch (e2) {
      setErr(e2.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="garmin-name-row" onSubmit={save}>
      <span className="garmin-name-label">Opponent</span>
      <input
        type="text"
        className="garmin-name-input"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label="Opponent"
        maxLength={60}
        placeholder="Who was it against?"
      />
      {dirty && <button type="submit" className="activity-classify-btn" disabled={saving}>Save</button>}
      {err && <span className="error">{err}</span>}
    </form>
  )
}
