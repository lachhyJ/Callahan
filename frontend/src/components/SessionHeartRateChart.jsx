import { useMemo, useRef, useState } from 'react'
import { buildTicks, linearScale, niceStep } from '../utils/chartScale'
import { exerciseBlocks, formatElapsed, hrDomain, hrSegments } from '../utils/sessionHeartRate'
import ChartGridLines from './ChartGridLines'

const WIDTH = 320
const HEIGHT = 170
const PAD_LEFT = 34
const PAD_RIGHT = 12
const PAD_TOP = 20
const PAD_BOTTOM = 26
const plotWidth = WIDTH - PAD_LEFT - PAD_RIGHT
const plotHeight = HEIGHT - PAD_TOP - PAD_BOTTOM

// Wrist heart rate across one gym session, with the exercise (or superset)
// being worked shaded behind the line. Bands alternate so adjacent blocks read
// apart, each carries its number, and the numbered legend underneath names
// them - at phone width the names themselves wouldn't fit on the chart.
// `sets` are the session's logged sets; ones without a tick time simply give no
// bands. Expects a stream with at least two samples (parent guards).
export default function SessionHeartRateChart({ stream, sets }) {
  const svgRef = useRef(null)
  const [activeIdx, setActiveIdx] = useState(null)

  // Only the readout changes as a finger moves, so none of this is redone for it.
  const { spanSec, ticks, xFor, yFor, clampBpm, bands, paths, minuteTicks } = useMemo(() => {
    const spanSec = stream.t[stream.t.length - 1]
    const [lo, hi] = hrDomain(stream.hr)
    const step = niceStep(hi - lo)
    const ticks = buildTicks(lo, hi, step, 0)

    const xFor = (sec) => PAD_LEFT + (sec / spanSec) * plotWidth
    const yFor = linearScale({ min: lo, max: hi, top: PAD_TOP, height: plotHeight })
    const clampBpm = (bpm) => Math.min(hi, Math.max(lo, bpm))

    // Blocks arrive in absolute ms; the chart's clock is seconds from the first
    // sample. Clipped to the chart, then dropped if nothing is left of them.
    const bands = exerciseBlocks(sets)
      .map((b, i) => ({
        n: i + 1,
        label: b.label,
        from: Math.max(0, b.startMs == null ? 0 : (b.startMs - stream.startEpochMs) / 1000),
        to: Math.min(spanSec, (b.endMs - stream.startEpochMs) / 1000),
      }))
      .filter((b) => b.to > b.from)

    const pathFor = (seg) => seg.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(p.t).toFixed(1)} ${yFor(clampBpm(p.bpm)).toFixed(1)}`).join(' ')

    // Minute ticks along the bottom, thinned so a 2 h session doesn't crowd.
    const totalMin = spanSec / 60
    const minuteStep = totalMin > 90 ? 30 : totalMin > 45 ? 15 : 10
    const minuteTicks = []
    for (let m = 0; m * 60 <= spanSec; m += minuteStep) minuteTicks.push(m)
    const paths = hrSegments(stream).filter((seg) => seg.length > 1).map(pathFor)

    return { spanSec, ticks, xFor, yFor, clampBpm, bands, paths, minuteTicks }
  }, [stream, sets])

  function handlePointerMove(e) {
    const svg = svgRef.current
    if (!svg) return
    const rect = svg.getBoundingClientRect()
    const clientX = e.touches ? e.touches[0].clientX : e.clientX
    const sec = ((((clientX - rect.left) / rect.width) * WIDTH - PAD_LEFT) / plotWidth) * spanSec
    // Nearest sample by time - the stream is sorted, but irregular, so search
    // rather than index arithmetic.
    let nearest = 0
    let nearestDist = Infinity
    for (let i = 0; i < stream.t.length; i += 1) {
      const d = Math.abs(stream.t[i] - sec)
      if (d < nearestDist) {
        nearestDist = d
        nearest = i
      }
    }
    setActiveIdx(nearest)
  }

  const active = activeIdx == null ? null : { t: stream.t[activeIdx], bpm: stream.hr[activeIdx] }
  const activeBand = active && bands.find((b) => active.t > b.from && active.t <= b.to)
  const activeX = active ? xFor(active.t) : 0
  const activePct = (activeX / WIDTH) * 100
  const tooltipRight = activePct > 50

  return (
    <div className="progression-chart session-hr-chart">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="progression-chart-svg"
        role="img"
        aria-label="Heart rate across the session"
        onPointerDown={handlePointerMove}
        onPointerMove={handlePointerMove}
        // A finger "leaves" as it lifts: keep the readout up after a tap.
        onPointerLeave={(e) => { if (e.pointerType !== 'touch') setActiveIdx(null) }}
        onTouchMove={handlePointerMove}
      >
        {bands.map((b) => (
          <g key={b.n}>
            {b.n % 2 === 1 && (
              <rect
                x={xFor(b.from)}
                y={PAD_TOP}
                width={xFor(b.to) - xFor(b.from)}
                height={plotHeight}
                className="season-band"
              />
            )}
            <text x={(xFor(b.from) + xFor(b.to)) / 2} y={PAD_TOP - 6} className="chart-tick-label" textAnchor="middle">
              {b.n}
            </text>
          </g>
        ))}

        <ChartGridLines ticks={ticks} y={yFor} x1={PAD_LEFT} x2={WIDTH - PAD_RIGHT} />

        {paths.map((d, i) => <path key={i} d={d} className="chart-line session-hr-line" />)}

        {minuteTicks.map((m) => (
          <text key={m} x={xFor(m * 60)} y={HEIGHT - 8} className="chart-tick-label" textAnchor={m === 0 ? 'start' : 'middle'}>
            {m === 0 ? '0' : `${m}m`}
          </text>
        ))}

        {active && (
          <>
            <line x1={activeX} x2={activeX} y1={PAD_TOP} y2={PAD_TOP + plotHeight} className="chart-crosshair" />
            <circle cx={activeX} cy={yFor(clampBpm(active.bpm))} r="4" className="chart-marker" />
          </>
        )}
      </svg>

      {active && (
        <div
          className="chart-tooltip session-hr-tooltip"
          style={{
            left: `${activePct}%`,
            transform: tooltipRight ? 'translateX(-100%)' : 'none',
            // A superset's name is long: wrap it in the room on this side.
            maxWidth: `${tooltipRight ? activePct : 100 - activePct}%`,
          }}
        >
          <strong>{active.bpm} bpm</strong>
          <span>{formatElapsed(active.t)}{activeBand ? ` · ${activeBand.label}` : ''}</span>
        </div>
      )}

      {bands.length > 0 && (
        <ol className="session-hr-legend">
          {bands.map((b) => (
            <li key={b.n}><span className="session-hr-legend-n">{b.n}</span>{b.label}</li>
          ))}
        </ol>
      )}
      <span className="trend-chart-caption">Wrist heart rate from your watch. The sensor can spike or drop out under grip, so read the shape rather than single readings.</span>
    </div>
  )
}
