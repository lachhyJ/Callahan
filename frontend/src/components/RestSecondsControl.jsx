const REST_PRESETS = [60, 90, 120, 150, 180]

// "rest 90 s", editable in place. Struck through while `active` is false, when
// something else decides the rest.
export function RestSecondsField({ className, active, title, label, value, onChange, onFocus, onBlur }) {
  return (
    <span
      className={`rest-control${className ? ` ${className}` : ''}${active ? '' : ' rest-control--dormant'}`}
      title={title}
    >
      rest{' '}
      <input
        type="number"
        inputMode="numeric"
        pattern="[0-9]*"
        min="0"
        step="15"
        className="rest-input"
        style={{ width: `${Math.max(String(value).length, 1) + 1}ch` }}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={(e) => {
          onFocus()
          e.target.select()
        }}
        onBlur={onBlur}
        aria-label={label}
      />
      s
    </span>
  )
}

// The usual lengths, shown while the field has focus. Pressing one must not take
// that focus: on the phone the row would close before the tap registered.
export function RestPresets({ className, value, onSelect }) {
  return (
    <div className={className ? `rest-presets ${className}` : 'rest-presets'}>
      {REST_PRESETS.map((preset) => (
        <button
          key={preset}
          type="button"
          className={value === preset ? 'rest-preset active' : 'rest-preset'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onSelect(preset)}
        >
          {preset}s
        </button>
      ))}
    </div>
  )
}
