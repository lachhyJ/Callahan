import { formatElapsed } from '../utils/sessionHeartRate'

// The watch app's blocks with their figures, numbered as on the stream chart.
export default function ClubSessionBlocks({ blocks }) {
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
    </section>
  )
}
