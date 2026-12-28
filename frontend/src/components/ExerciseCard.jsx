import { Link } from 'react-router-dom'
import { isSupersetGroupConfigOwner, isSupersetGroupRestActive, isSupersetRestOwner, supersetGroupBounds, supersetGroupLabel, showsBreather, autofillHint } from '../activeWorkout'
import { taperSetHint } from '../workoutRows'
import CueInput from './CueInput'
import { RestPresets, RestSecondsField } from './RestSecondsControl'
import SetRow from './SetRow'

// One exercise: its header, rest length, notes and set table. `restingName` is the
// exercise the running rest belongs to. `actions` as in SetRow, which gets it too.
export default function ExerciseCard({
  exercises, exIdx, now, restingName, taper, rearranging, breatherSeconds, restFocused, supersetRestFocused,
  movePopup, openTypeMenu, lbInputs, holdTimer, actions,
}) {
  const {
    updateSupersetRest, setFocusedSupersetRestExIdx, handleSupersetRestBlur, selectSupersetRestPreset,
    moveExercise, removeExercise, updateCueLocal, handleCueBlur,
    updateExerciseRest, setFocusedRestExIdx, handleRestBlur, selectRestPreset,
    startBreather, cycleBreather, updateNotes, addSet,
  } = actions
  const ex = exercises[exIdx]
  const isResting = restingName === ex.exerciseName
  const [gStart, gEnd] = supersetGroupBounds(exercises, exIdx)
  const inSuperset = gEnd > gStart
  const isGroupConfigOwner = isSupersetGroupConfigOwner(exercises, exIdx)
  const hint = autofillHint(ex.sets)
  const supersetPos = !inSuperset ? '' : exIdx === gStart ? ' superset-first' : exIdx === gEnd ? ' superset-last' : ' superset-mid'
  return (
    <div id={`exercise-card-${ex.exerciseId}`} className={`exercise-card${inSuperset ? ' superset-member' : ''}${supersetPos}`}>
      {isGroupConfigOwner && (
        <div className="superset-pill-row">
          <span className="superset-pill">{supersetGroupLabel(exercises, exIdx)} · {gEnd - gStart + 1}</span>
          <RestSecondsField
            className="superset-rest-control"
            active={isSupersetGroupRestActive(exercises, exIdx)}
            title={isSupersetGroupRestActive(exercises, exIdx) ? 'Rest used between rounds of this whole superset' : 'Not used — only one exercise in this superset still has work, so its own rest applies instead'}
            label={`Superset rest time for the ${ex.exerciseName} group`}
            value={ex.supersetRestSeconds ?? 90}
            onChange={(value) => updateSupersetRest(exIdx, value)}
            onFocus={() => setFocusedSupersetRestExIdx(exIdx)}
            onBlur={() => handleSupersetRestBlur(exIdx)}
          />
        </div>
      )}
      {isGroupConfigOwner && supersetRestFocused && (
        <RestPresets
          className="superset-rest-presets"
          value={ex.supersetRestSeconds ?? 90}
          onSelect={(preset) => selectSupersetRestPreset(exIdx, preset)}
        />
      )}
      <div className="exercise-card-header">
        <div className="exercise-card-title">
          <h2>
            <Link to={`/exercises/${ex.exerciseId}`} className="exercise-name-btn">
              {ex.exerciseName}
            </Link>
          </h2>
          {ex.primaryMuscle && <span className="primary-muscle">{ex.primaryMuscle}</span>}
          {(ex.readyToProgress || ex.readyAtStart) && (
            <Link
              to={`/exercises/${ex.exerciseId}`}
              className={ex.readyToProgress ? 'ready-to-progress-badge' : 'ready-to-progress-badge ready-to-progress-badge--spent'}
              aria-hidden={ex.readyToProgress ? undefined : true}
              tabIndex={ex.readyToProgress ? undefined : -1}
            >
              Ready to add weight
            </Link>
          )}
          {isResting && (
            <span className="resting-badge" role="status" aria-label="Resting" title="Resting">
              <span className="resting-dot" />
            </span>
          )}
        </div>
        {rearranging ? (
          <div className="exercise-move-controls">
            <button type="button" onClick={() => moveExercise(exIdx, -1)} disabled={exIdx === 0} aria-label={`Move ${ex.exerciseName} up`}>▲</button>
            <button type="button" onClick={() => moveExercise(exIdx, 1)} disabled={exIdx === exercises.length - 1} aria-label={`Move ${ex.exerciseName} down`}>▼</button>
            <button type="button" onClick={() => removeExercise(exIdx)} aria-label={`Remove ${ex.exerciseName}`}>✕</button>
          </div>
        ) : (
          <button type="button" className="remove-exercise-btn" onClick={() => removeExercise(exIdx)} aria-label={`Remove ${ex.exerciseName}`}>
            Remove
          </button>
        )}
      </div>
      {ex.workoutTemplateExerciseId && (
        <CueInput
          placeholder="What to focus on for this exercise…"
          value={ex.cue}
          onChange={(e) => updateCueLocal(exIdx, e.target.value)}
          onBlur={() => handleCueBlur(exIdx)}
          ariaLabel={`Focus cue for ${ex.exerciseName}`}
        />
      )}
      <p className="target-reps">
        {ex.targetReps ? `Target: ${ex.targetSets} × ${ex.targetReps} · ` : ''}
        <RestSecondsField
          active={isSupersetRestOwner(exercises, exIdx)}
          title={isSupersetRestOwner(exercises, exIdx) ? undefined : 'Not used while more than one exercise in this superset still has work — the group\'s shared rest timer applies instead'}
          label={`Rest time for ${ex.exerciseName}`}
          value={ex.restSeconds}
          onChange={(value) => updateExerciseRest(exIdx, value)}
          onFocus={() => setFocusedRestExIdx(exIdx)}
          onBlur={() => handleRestBlur(exIdx)}
        />
        {showsBreather(ex) && <span className="breather-control">
          <button type="button" className="breather-btn" onClick={() => startBreather(exIdx)}>
            Breather
          </button>
          <button
            type="button"
            className="breather-btn"
            onClick={cycleBreather}
            aria-label={`Breather length ${breatherSeconds} seconds, tap to change`}
          >
            {breatherSeconds}s
          </button>
        </span>}
        {ex.tempo && <span className="tempo-badge" title="Eccentric : pause : concentric">Tempo {ex.tempo}</span>}
      </p>
      {taperSetHint(ex, taper) !== null && (
        <p className="taper-nudge taper-nudge-exercise">{taperSetHint(ex, taper)}</p>
      )}
      {restFocused && (
        <RestPresets value={ex.restSeconds} onSelect={(preset) => selectRestPreset(exIdx, preset)} />
      )}
      <input
        type="text"
        placeholder="Add notes here…"
        className="exercise-notes-input"
        value={ex.notes}
        onChange={(e) => updateNotes(exIdx, e.target.value)}
      />
      {hint && (
        <p className={hint === 'spent' ? 'weight-autofilled-hint weight-autofilled-hint--spent' : 'weight-autofilled-hint'}>
          Grey weights are auto-filled — not yet your value for today
        </p>
      )}
      <table>
        <thead>
          <tr>
            <th>Set</th>
            <th>Previous</th>
            {ex.isTimeBased ? (
              <th colSpan={2}>Hold{ex.isPerSide ? ' / side' : ''}</th>
            ) : ex.isBodyweight ? (
              <th colSpan={2}>Reps</th>
            ) : (
              <>
                <th>Kg</th>
                <th>Reps</th>
              </>
            )}
            <th></th>
          </tr>
        </thead>
        <tbody>
          {ex.sets.map((s, setIdx) => (
            <SetRow
              key={setIdx}
              ex={ex}
              exIdx={exIdx}
              setIdx={setIdx}
              number={ex.sets.slice(0, setIdx + 1).filter((x) => x.type !== 'Warmup').length}
              moving={movePopup?.exIdx === exIdx && movePopup?.setIdx === setIdx}
              menuOpen={openTypeMenu?.exIdx === exIdx && openTypeMenu?.setIdx === setIdx}
              lbValue={lbInputs[`${exIdx}-${setIdx}`]}
              hold={holdTimer && s.holdId === holdTimer.id ? holdTimer : null}
              now={now}
              actions={actions}
            />
          ))}
        </tbody>
      </table>
      <button type="button" className="add-set-btn" onClick={() => addSet(exIdx)}>+ Add set</button>
    </div>
  )
}
