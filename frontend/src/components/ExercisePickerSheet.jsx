import { useState } from 'react'
import { createPortal } from 'react-dom'
import { createExercise } from '../api/client'
import { shouldOfferCreate } from '../utils/exerciseCreate'
import { KEYBOARD_ACCESSORY_HEIGHT, useKeyboardInset } from '../useKeyboardInset'

// Mirrors ExerciseCategory in the backend - the API rejects anything else.
const EXERCISE_CATEGORIES = ['Push', 'Pull', 'Legs', 'Core', 'Cardio', 'Other']

// The "Add an exercise" sheet: search the catalog, pick one, or create a new
// exercise when the search rules the name out. Mounted fresh each time it
// opens, so the search and create form always start empty. The catalog itself
// is cached by the page across opens.
export default function ExercisePickerSheet({ pickable, loadFailed, onRetry, addedExerciseIds, onPick, onCreated, onClose }) {
  const [exercisePickerQuery, setExercisePickerQuery] = useState('')
  // Creating a brand-new exercise from inside the picker. The category starts
  // unset and Create stays disabled until one is picked - defaulting it to
  // "Other" just meant every exercise created in a hurry landed there.
  const [creatingNewExercise, setCreatingNewExercise] = useState(false)
  const [newExerciseCategory, setNewExerciseCategory] = useState(null)
  const [creatingExercise, setCreatingExercise] = useState(false)
  const [createExerciseError, setCreateExerciseError] = useState(null)
  // Same keyboard avoidance as PlateCalcSheet: the sheet is pinned to the
  // bottom of the layout viewport, which the keyboard doesn't shrink, so a
  // short filtered list left the search field itself behind the keyboard.
  // While the keyboard is up the sheet sits on top of it at a fixed height,
  // so it doesn't jump with every keystroke as the results shrink.
  const keyboardInset = useKeyboardInset()
  const keyboardLift = keyboardInset > 0 ? keyboardInset + KEYBOARD_ACCESSORY_HEIGHT : 0

  async function handleCreate(name) {
    setCreateExerciseError(null)
    setCreatingExercise(true)
    try {
      const created = await createExercise({ name, category: newExerciseCategory })
      await onCreated(created)
    } catch (err) {
      setCreateExerciseError(err.message)
    } finally {
      setCreatingExercise(false)
    }
  }

    const query = exercisePickerQuery.trim().toLowerCase()
    const options = (pickable ?? []).filter(
      (e) => !addedExerciseIds.has(e.id) && e.name.toLowerCase().includes(query)
    )
    const fromOtherTemplates = options.filter((e) => e.templateNames.length > 0)
    const rest = options.filter((e) => e.templateNames.length === 0)
    // Offer to create only once the search has ruled the name out.
    // `pickable` is the whole catalog, including anything already
    // added to this workout (which only `options` filters out), so it's the
    // right list to check against - see shouldOfferCreate for why the match
    // is case- and whitespace-insensitive.
    const typedName = exercisePickerQuery.trim()
    const offerCreate = shouldOfferCreate(exercisePickerQuery, pickable)

    // Portalled to <body> for the same reason as PlateCalcSheet: position:fixed
    // inside the scroll container rides along with a scroll on iOS WKWebView.
    return createPortal(
      <>
        <div className="sheet-backdrop visible" onClick={onClose} />
        <div
          className="day-detail-sheet exercise-picker-sheet open"
          style={
            keyboardLift > 0
              ? {
                  top: 'var(--space-xl)',
                  bottom: keyboardLift,
                  maxHeight: 'none',
                }
              : undefined
          }
          role="dialog"
          aria-modal="true"
          aria-label="Add an exercise"
        >
          <div className="day-detail-sheet-header">
            <strong>Add an exercise</strong>
            <button type="button" className="sheet-close-btn" onClick={onClose}>×</button>
          </div>
          <input
            type="text"
            autoFocus
            placeholder="Search exercises…"
            value={exercisePickerQuery}
            onChange={(e) => setExercisePickerQuery(e.target.value)}
            className="exercise-picker-search"
          />
          {pickable === null && !loadFailed && <p>Loading exercises…</p>}
          {pickable === null && loadFailed && (
            <>
              <p className="error">Couldn't load your exercises.</p>
              <button type="button" className="exercise-create-open" onClick={onRetry}>Try again</button>
            </>
          )}
          <div className="exercise-picker-list">
            {fromOtherTemplates.length > 0 && (
              <>
                <h3 className="exercise-picker-group-heading">From your other templates</h3>
                {fromOtherTemplates.map((e) => (
                  <button key={e.id} type="button" className="exercise-picker-item" onClick={() => onPick(e)}>
                    <span>{e.name}</span>
                    <span className="exercise-picker-meta">{e.templateNames.join(', ')}</span>
                  </button>
                ))}
              </>
            )}
            {rest.length > 0 && (
              <>
                {fromOtherTemplates.length > 0 && <h3 className="exercise-picker-group-heading">All exercises</h3>}
                {rest.map((e) => (
                  <button key={e.id} type="button" className="exercise-picker-item" onClick={() => onPick(e)}>
                    <span>{e.name}</span>
                  </button>
                ))}
              </>
            )}
            {pickable !== null && options.length === 0 && !offerCreate && <p>No matching exercises.</p>}
          </div>

          {offerCreate && (
            <div className="exercise-create">
              {!creatingNewExercise ? (
                <button
                  type="button"
                  className="exercise-create-open"
                  onClick={() => setCreatingNewExercise(true)}
                >
                  + Create "{typedName}"
                </button>
              ) : (
                <>
                  <p className="exercise-create-label">
                    New exercise "{typedName}" — pick a category
                  </p>
                  <div className="exercise-create-categories">
                    {EXERCISE_CATEGORIES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        className={c === newExerciseCategory
                          ? 'exercise-create-category active'
                          : 'exercise-create-category'}
                        onClick={() => setNewExerciseCategory(c)}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                  {createExerciseError && <p className="error">{createExerciseError}</p>}
                  <button
                    type="button"
                    disabled={creatingExercise || newExerciseCategory === null}
                    onClick={() => handleCreate(typedName)}
                  >
                    {creatingExercise ? 'Creating…' : `Create and add`}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </>
    , document.body)
}
