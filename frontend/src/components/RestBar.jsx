import { formatClock } from '../utils/format'

// The running rest, pinned above the tab bar.
export default function RestBar({ restTimer, now, onAdjust, onSkip }) {
  const remainingSeconds = Math.max(0, Math.round((restTimer.endAt - now.getTime()) / 1000))
  const progress = restTimer.totalSeconds > 0 ? remainingSeconds / restTimer.totalSeconds : 0
  const urgent = progress < 0.15
  return (
    <div className="rest-bar">
      <div
        className={urgent ? 'rest-progress urgent' : 'rest-progress'}
        style={{ transform: `scaleX(${progress})` }}
      />
      <button type="button" onClick={() => onAdjust(-15)}>-15</button>
      <span className="rest-countdown">{formatClock(remainingSeconds)}</span>
      <button type="button" onClick={() => onAdjust(15)}>+15</button>
      <button type="button" className="skip-btn" onClick={onSkip}>Skip</button>
    </div>
  )
}
