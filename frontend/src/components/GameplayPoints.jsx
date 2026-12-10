import { formatTimeOfDay } from '../dateUtils'
import { formatElapsed } from '../utils/sessionHeartRate'
import { halves } from '../utils/gameplayPoints'

// Point-by-point figures for one gameplay block, read from the lap presses.
export default function GameplayPoints({ analysis, startTimeLocal }) {
  const { points, flags } = analysis
  const split = halves(points)
  // The clock time if known, else time into the session.
  const when = (sec) => startTimeLocal
    ? formatTimeOfDay(new Date(new Date(startTimeLocal).getTime() + sec * 1000))
    : formatElapsed(sec)

  if (points.length === 0) return <p className="game-method-note">No points: this block needs lap presses between points.</p>

  return (
    <>
      <table className="club-blocks">
        <thead>
          <tr><th>Point</th><th>Time</th><th>m</th><th>Fast m</th><th>Avg HR</th><th>Rest</th></tr>
        </thead>
        <tbody>
          {points.map((p, i) => (
            <tr key={p.startSec}>
              <td><span className="club-blocks-number">{i + 1}</span>{when(p.startSec)}</td>
              <td>{formatElapsed(p.durationSec)}</td>
              <td>{Math.round(p.distanceM)}</td>
              <td>{Math.round(p.highSpeedM)}</td>
              <td>{p.avgHr ?? '–'}</td>
              <td>{formatElapsed(p.restSec)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {split && (
        <p className="game-method-note">
          First half of points: {split.first.metresPerMin} m/min, {split.first.fastPerPoint} fast m a point.
          Second half: {split.second.metresPerMin} m/min, {split.second.fastPerPoint} fast m a point.
        </p>
      )}
      {flags.length > 0 && (
        <div className="game-method-note">
          <p>Check these presses. There was hard running during a rest, so a point may have started late or without a press:</p>
          <ul>
            {flags.map((f) => <li key={f.atSec}>{when(f.atSec)}, up to {f.mps.toFixed(1)} m/s</li>)}
          </ul>
        </div>
      )}
    </>
  )
}
