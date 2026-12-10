import { formatElapsed } from '../utils/sessionHeartRate'
import GameplayPoints from './GameplayPoints'

// The watch app's blocks with their figures, numbered as on the stream chart.
export default function ClubSessionBlocks({ blocks, startTimeLocal, onSetAnalysis, busy }) {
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
      {gameplay.map((b) => (
        <div key={b.startSec}>
          {b.analysis && (
            <>
              <h2 className="trend-chart-title">Points · block {b.number}</h2>
              <GameplayPoints analysis={b.analysis} startTimeLocal={startTimeLocal} />
            </>
          )}
          <button type="button" className="secondary-btn club-analysis-toggle" disabled={busy} onClick={() => onSetAnalysis(b.blockStartSeconds, !b.analysis)}>
            {b.analysis ? 'Hide points' : 'Show points'} for block {b.number}
          </button>
        </div>
      ))}
    </section>
  )
}
