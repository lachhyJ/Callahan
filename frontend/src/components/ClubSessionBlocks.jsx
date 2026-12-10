import { formatElapsed } from '../utils/sessionHeartRate'
import { Link } from 'react-router-dom'
import { ChevronRightIcon } from '../icons'
import { summary } from '../utils/gameplayPoints'

// The watch app's blocks with their figures, numbered as on the stream chart.
export default function ClubSessionBlocks({ blocks, sessionId, onAnalyse, busy }) {
  const gameplay = blocks.map((b, i) => ({ ...b, number: i + 1 })).filter((b) => b.kind === 'gameplay')
  return (
    <section>
      <h2 className="trend-chart-title">Blocks</h2>
      <table className="club-blocks">
        <thead>
          <tr><th>Block</th><th>Time</th><th>km</th><th>Fast m</th><th>Avg HR</th></tr>
        </thead>
        <tbody>
          {blocks.map((b, i) => (
            <tr key={b.startSec}>
              <td><span className="club-blocks-number">{i + 1}</span>{b.name}</td>
              <td>{formatElapsed(b.durationSec)}</td>
              <td>{b.distanceM == null ? '–' : (b.distanceM / 1000).toFixed(2)}</td>
              <td>{Math.round(b.highSpeedM)}</td>
              <td>{b.avgHr ?? '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {gameplay.map((b) => {
        const label = gameplay.length > 1 ? ` · block ${b.number}` : ''
        if (!b.analysis) {
          return (
            <button key={b.startSec} type="button" className="secondary-btn game-row-link" disabled={busy} onClick={() => onAnalyse(b.blockStartSeconds)}>
              <span>Analyse gameplay{label}</span>
              <ChevronRightIcon />
            </button>
          )
        }
        const { count, liveSec } = summary(b.analysis.points)
        return (
          <Link key={b.startSec} className="game-row-link" to={`/club-sessions/${sessionId}/gameplay/${b.blockStartSeconds}`}>
            <span>{count} {count === 1 ? 'point' : 'points'}, {Math.round(liveSec / 60)} min played{label}</span>
            <ChevronRightIcon />
          </Link>
        )
      })}
    </section>
  )
}
