import { createPortal } from 'react-dom'
import { PlateIcon } from '../icons'
import { PROGRESSION_PERCENTAGES, getEquipmentType, pinStackJumps } from '../plateCalc'
import { KEYBOARD_ACCESSORY_HEIGHT } from '../useKeyboardInset'

// The strip above the keyboard while a weight is being typed: plate calculator,
// next jumps for pin stacks, and the kg/lb switch.
export default function WeightToolbar({ exercise, set, isLb, keyboardInset, onToggleCalc, onJump, onToggleUnit }) {
  const calcHidden = getEquipmentType(exercise.exerciseId, exercise.exerciseName) === 'hidden'
  // Pin-stack exercises have no plate maths, so the calculator was only
  // ever a way into the next-jump chips — and a Hide setting kept hiding
  // them. Show them right here instead. The kg/lb toggle doubles as the
  // rounding grid (0.5kg vs whole lb) while we find out which one the
  // stacks really follow, and each chip prints the other unit too.
  const previousKg = Number(set.previous?.weightKg)
  const jumps =
    calcHidden && set.type !== 'Warmup' && previousKg > 0
      ? pinStackJumps(previousKg, PROGRESSION_PERCENTAGES, isLb ? 'lb' : 'kg')
      : []
  // Portalled to <body>, same reason as ConfirmSheet: position:fixed
  // inside .app-content (the scroll container) rides along with the
  // scroll gesture on iOS WKWebView instead of staying pinned to the
  // viewport, only settling into its real spot once scrolling fully
  // stops — which is exactly why this landed in a different place
  // depending on how far the page had to scroll to bring the newly
  // focused field into view, not which field it was (reported
  // 2026-09-16). A screenshot taken mid-scroll (or mid the "still
  // catching up" window right after) catches it wherever that
  // scroll-coupled position happened to be.
  return createPortal(
    <div
      className={jumps.length > 0 ? 'weight-input-toolbar weight-input-toolbar--jumps' : 'weight-input-toolbar'}
      style={{ bottom: keyboardInset + KEYBOARD_ACCESSORY_HEIGHT }}
    >
      <button
        type="button"
        className={calcHidden ? 'weight-input-toolbar-calc minimal' : 'weight-input-toolbar-calc'}
        aria-label="Plate calculator"
        onClick={onToggleCalc}
      >
        <PlateIcon width={14} height={14} /> {!calcHidden && 'Calculator'}
      </button>
      {jumps.length > 0 && (
        <div className="weight-input-toolbar-jumps">
          {jumps.map((jump) => (
            <button
              key={jump.pct}
              type="button"
              className="weight-input-toolbar-jump"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onJump(jump)}
              aria-label={`Next jump plus ${jump.pct} percent: ${jump.kg} kilograms, ${jump.lb} pounds`}
              title={`+${jump.pct}%`}
            >
              <b>{isLb ? jump.lb : jump.kg}</b>
              <span>{isLb ? `${jump.kg} kg` : `${jump.lb} lb`}</span>
              <i className="weight-input-toolbar-jump-pct">+{jump.pct}%</i>
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        className="weight-input-toolbar-unit"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onToggleUnit}
      >
        {isLb ? 'lb' : 'kg'}
      </button>
    </div>,
    document.body,
  )
}
