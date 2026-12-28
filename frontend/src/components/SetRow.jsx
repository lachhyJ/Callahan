import { canMoveSetRow } from '../activeWorkout'
import { SET_TYPE_OPTIONS } from '../workoutRows'
import { CheckIcon } from '../icons'
import { SET_TYPE_LABELS, formatClock, formatLoggedSet } from '../utils/format'

// A ref for the set-type menu: opened off a row at the bottom of the screen it
// would run past the edge, so it opens upward there.
function openUpwardIfClipped(menu) {
  if (!menu) return
  const limit = document.getElementById('app-scroll')?.getBoundingClientRect().bottom ?? window.innerHeight
  if (menu.getBoundingClientRect().bottom > limit) menu.classList.add('set-type-menu--up')
}

// One set. `number` counts working sets only, `lbValue` is what was typed while the
// weight is in pounds, and `hold` is the running countdown if it is this row's.
// `actions` are the page's own functions, which find the set by its two indexes.
export default function SetRow({ ex, exIdx, setIdx, number, moving, menuOpen, lbValue, hold, now, actions }) {
  const {
    setNumberHandlers, tickPointerHandlers, pointerTapHandlers, setMovePopup, moveSet,
    setOpenTypeMenu, setType, removeSet, startHold, stopHold,
    updateSet, toggleWeightSign, updateLbInput, setFocusedWeightCell, scrollToSetRow,
    handleWeightBlur,
  } = actions
  const s = ex.sets[setIdx]
  return (
    <tr id={`set-${exIdx}-${setIdx}`} className={s.completed ? 'set-row completed' : 'set-row'}>
      <td className="set-number-cell">
        <button
          type="button"
          className={`set-number set-type-${s.type.toLowerCase()}${moving ? ' set-number--held' : ''}`}
          {...setNumberHandlers(exIdx, setIdx)}
        >
          {SET_TYPE_LABELS[s.type] || number}
        </button>
        {moving && (
          <>
            <div className="picker-backdrop" onClick={() => setMovePopup(null)} />
            <div className="set-move-popup" role="group" aria-label="Move set">
              {[-1, 1].map((dir) => {
                const can = canMoveSetRow(ex.sets, setIdx, dir)
                return (
                  <button
                    key={dir}
                    type="button"
                    className="set-move-btn"
                    aria-label={dir < 0 ? 'Move set up' : 'Move set down'}
                    aria-disabled={!can}
                    {...pointerTapHandlers(`move-${dir}`, () => moveSet(exIdx, setIdx, dir))}
                  >
                    {dir < 0 ? '▲' : '▼'}
                  </button>
                )
              })}
            </div>
          </>
        )}
        {menuOpen && (
          <>
          <div className="picker-backdrop" onClick={() => setOpenTypeMenu(null)} />
          <div className="set-type-menu" ref={openUpwardIfClipped}>
            {SET_TYPE_OPTIONS.map((opt) => (
              <button key={opt} type="button" onClick={() => setType(exIdx, setIdx, opt)}>
                {opt}
              </button>
            ))}
            <button type="button" className="remove-option" onClick={() => removeSet(exIdx, setIdx)}>
              Remove set
            </button>
          </div>
          </>
        )}
      </td>
      <td className="previous-cell">
        {s.previous && (!ex.isTimeBased || s.previous.durationSeconds != null)
          ? formatLoggedSet(s.previous, { isBodyweight: ex.isBodyweight })
          : '—'}
      </td>
      {ex.isTimeBased ? (
        <td colSpan={2}>
          {(() => {
            const running = hold !== null
            const remaining = running
              ? Math.max(0, Math.round((hold.endsAt - now.getTime()) / 1000))
              : null
            return (
              <div className="hold-cell">
                {running ? (
                  <>
                    {hold.phase === 'gap' ? (
                      <span className="hold-countdown hold-gap">side 2 in {remaining}s</span>
                    ) : (
                      <>
                        <span className="hold-countdown">{formatClock(remaining)}</span>
                        {ex.isPerSide && <span className="hold-side">side {hold.side}</span>}
                      </>
                    )}
                    <button type="button" className="hold-stop" onClick={stopHold}>
                      Stop
                    </button>
                  </>
                ) : (
                  <>
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      aria-label="Hold seconds"
                      placeholder="0"
                      value={s.durationSeconds}
                      onChange={(e) => updateSet(exIdx, setIdx, 'durationSeconds', e.target.value)}
                      onFocus={(e) => e.target.select()}
                      className={!s.completed && s.durationSeconds !== '' ? 'prefilled' : ''}
                    />
                    <span className="hold-unit">s</span>
                    {!s.completed && (
                      <button
                        type="button"
                        className="hold-start"
                        disabled={!(Number(s.durationSeconds) > 0)}
                        onClick={() => startHold(exIdx, setIdx)}
                      >
                        Start
                      </button>
                    )}
                  </>
                )}
              </div>
            )
          })()}
        </td>
      ) : (
        <>
      {!ex.isBodyweight && (
      <td>
        {(() => {
          const cellKey = `${exIdx}-${setIdx}`
          const isLb = lbValue !== undefined
          const isAssisted = ex.isAssisted
          return (
            <div className="weight-cell">
              {isAssisted && (
                <button
                  type="button"
                  className="sign-toggle-btn"
                  tabIndex={-1}
                  aria-label="Toggle negative (assisted)"
                  onClick={() => toggleWeightSign(exIdx, setIdx, cellKey)}
                >
                  ±
                </button>
              )}
              <input
                type="text"
                inputMode="decimal"
                placeholder="0"
                value={isLb ? lbValue : s.weightKg}
                onChange={(e) =>
                  isLb
                    ? updateLbInput(exIdx, setIdx, e.target.value)
                    : updateSet(exIdx, setIdx, 'weightKg', e.target.value)
                }
                onFocus={(e) => {
                  setFocusedWeightCell(cellKey)
                  e.target.select()
                  // iOS only auto-scrolls a focused input into view on a
                  // genuine keyboard open/close transition — tapping a
                  // different field while the keyboard is already up
                  // doesn't re-trigger it, leaving the page scrolled to
                  // wherever the *first* field in this keyboard session
                  // was. Force it explicitly so every focus lands the
                  // same way regardless of what came before. Not the
                  // default block:'center': centering in the *full* page
                  // lands past halfway of what's actually visible once
                  // the keyboard/toolbar eat the bottom portion (reported
                  // 2026-09-16) — and not block:'start' either, tried the
                  // same day, which collides with the sticky table header
                  // (reported 2026-09-17). A small fixed offset threads
                  // both.
                  scrollToSetRow(exIdx, setIdx, { topOffset: 90 })
                }}
                onBlur={() => handleWeightBlur(cellKey, exIdx, setIdx)}
                className={!s.weightIsUserEntered && s.weightKg !== '' && !s.completed ? 'prefilled' : ''}
              />
            </div>
          )
        })()}
      </td>
      )}
      <td colSpan={ex.isBodyweight ? 2 : undefined}>
        <input
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          value={s.reps}
          onChange={(e) => updateSet(exIdx, setIdx, 'reps', e.target.value)}
          onFocus={(e) => e.target.select()}
          className={s.previous && !s.completed ? 'prefilled' : ''}
        />
      </td>
        </>
      )}
      <td>
        <button
          type="button"
          className={s.completed ? 'check-btn checked' : 'check-btn'}
          {...tickPointerHandlers(exIdx, setIdx)}
          aria-label={s.completed ? 'Mark set incomplete' : 'Mark set complete'}
        >
          {s.completed ? <CheckIcon /> : null}
        </button>
      </td>
    </tr>
  )
}
