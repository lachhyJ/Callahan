import { completedSetsFor } from '../workoutRows'
import { formatElapsed, formatLoggedSet } from '../utils/format'

// The screen between Finish and saving. `children` are the page's sheets: this
// replaces the whole page, so they have to be drawn here to open at all.
export default function FinishSummary({ name, exercises, stats, gaps, elapsedMs, error, saving, onBack, onSave, onDiscard, children }) {
  const exercisesWithCompletedSets = exercises
    .map((ex) => ({ ex, sets: completedSetsFor(ex) }))
    .filter(({ sets }) => sets.length > 0)

  return (
    <main className="page">
      <h1>Finish {name || 'workout'}?</h1>
      <div className="live-stats">
        <span>{formatElapsed(elapsedMs)}</span>
        <span>{stats.volume.toLocaleString()} kg</span>
        <span>{stats.setCount} set{stats.setCount === 1 ? '' : 's'}</span>
      </div>
      {error && <p className="error">{error}</p>}
      {exercisesWithCompletedSets.length === 0 && <p>No completed sets — nothing to save.</p>}
      {exercisesWithCompletedSets.map(({ ex, sets }) => (
        <div key={ex.exerciseId} className="summary-exercise">
          <h2>{ex.exerciseName}</h2>
          <ul className="summary-set-list">
            {sets.map((s, i) => (
              <li key={i}>
                {formatLoggedSet(s, { isBodyweight: ex.isBodyweight, isPerSide: ex.isPerSide })}{s.type !== 'Normal' ? ` (${s.type})` : ''}
              </li>
            ))}
          </ul>
          {ex.notes && <p className="notes">{ex.notes}</p>}
        </div>
      ))}
      {gaps.length > 0 && (
        <p className="taper-nudge">
          Planned sets not logged: {gaps.map((g) => `${g.name} ×${g.missing}`).join(', ')}
        </p>
      )}
      <div className="summary-actions">
        <button type="button" className="back-btn" onClick={onBack}>← Back to workout</button>
        <button type="button" onClick={onSave} disabled={saving || stats.setCount === 0}>
          {saving ? 'Saving…' : 'Save workout'}
        </button>
        <button type="button" className="discard-btn" onClick={onDiscard}>Discard workout</button>
      </div>
      {children}
    </main>
  )
}
