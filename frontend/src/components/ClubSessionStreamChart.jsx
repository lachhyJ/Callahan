import { useMemo, useRef, useState } from 'react'
import { buildTicks, linearScale, niceStep } from '../utils/chartScale'
import { hrDomain, formatElapsed } from '../utils/sessionHeartRate'
import { HIGH_SPEED_MPS, bucketStream, hrRuns, lapAt, nearestPoint } from '../utils/clubStream'
import ChartGridLines from './ChartGridLines'

const WIDTH = 320
// Just wide enough for a three-digit bpm label, so the plot lines up with the
// text column above it instead of sitting indented.
const PAD_LEFT = 25
const PAD_RIGHT = 4
const PAD_TOP = 18 // room for lap numbers above the speed panel
const PANEL_H = 96
const PANEL_GAP = 22 // room for the HR panel's title
const PAD_BOTTOM = 22
const PLOT_W = WIDTH - PAD_LEFT - PAD_RIGHT
// About one point per plot unit (~28 s slices on a 2 h session). Twice that
// read as a sawtooth at phone width; each point still keeps its slice's peak
// speed, so sprints survive the coarser slicing.
const POINTS = PLOT_W

// A lap number is only drawn when its band is wide enough to hold one.
const MIN_LABEL_WIDTH = 9

// Speed and heart rate across one club session, on a shared time axis, with
// the watch app's blocks shaded behind both, or the laps when there are none. Two panels rather than two lines on
// one axis, since m/s and bpm share no scale. `stream` is the
// /api/club-sessions/{id}/stream body; hr may be null (track synced before HR
// was kept), in which case only the speed panel is drawn.
export default function ClubSessionStreamChart({ stream }) {
  const svgRef = useRef(null)
  const [activeSec, setActiveSec] = useState(null)

  const spanSec = stream.t[stream.t.length - 1]
  const runs = useMemo(
    () => bucketStream(stream, Math.max(2, spanSec / POINTS)),
    [stream, spanSec],
  )
  const hrLines = useMemo(() => hrRuns(runs), [runs])
  const hasHr = hrLines.length > 0
  const laps = stream.laps ?? []
  const blocks = stream.blocks ?? []
  // Blocks replace the lap bands: a watch-app session has dozens of laps.
  const bands = blocks.length > 0 ? blocks : laps

  const speedTop = PAD_TOP
  const hrTop = speedTop + PANEL_H + PANEL_GAP
  const height = (hasHr ? hrTop + PANEL_H : speedTop + PANEL_H) + PAD_BOTTOM
  const plotBottom = height - PAD_BOTTOM

  const xFor = (sec) => PAD_LEFT + (sec / spanSec) * PLOT_W

  // Speed axis from 0, to at least a little over the high-speed line so it
  // always shows.
  const peak = Math.max(HIGH_SPEED_MPS + 0.5, ...runs.flat().map((p) => p.spd))
  const spdStep = niceStep(peak)
  const spdHi = Math.ceil(peak / spdStep) * spdStep
  const spdTicks = buildTicks(0, spdHi, spdStep, 1)
  const ySpd = linearScale({ min: 0, max: spdHi, top: speedTop, height: PANEL_H })

  const hrValues = hasHr ? hrLines.flat().map((p) => p.hr) : []
  const [hrLo, hrHi] = hasHr ? hrDomain(hrValues) : [0, 1]
  const hrTicks = hasHr ? buildTicks(hrLo, hrHi, niceStep(hrHi - hrLo), 0) : []
  const yHr = linearScale({ min: hrLo, max: hrHi, top: hrTop, height: PANEL_H })
  const clampHr = (v) => Math.min(hrHi, Math.max(hrLo, v))

  const path = (pts, y) => pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(p.t).toFixed(1)} ${y(p).toFixed(1)}`).join(' ')

  const totalMin = spanSec / 60
  const minuteStep = totalMin > 90 ? 30 : totalMin > 45 ? 15 : 10
  const minuteTicks = []
  for (let m = 0; m * 60 <= spanSec; m += minuteStep) minuteTicks.push(m)

  function handlePointerMove(e) {
    const svg = svgRef.current
    if (!svg) return
    const rect = svg.getBoundingClientRect()
    const clientX = e.touches ? e.touches[0].clientX : e.clientX
    const sec = ((((clientX - rect.left) / rect.width) * WIDTH - PAD_LEFT) / PLOT_W) * spanSec
    setActiveSec(Math.min(spanSec, Math.max(0, sec)))
  }

  const active = activeSec == null ? null : nearestPoint(runs, activeSec)
  const activeBand = active && lapAt(bands, active.t)
  const activeLabel = activeBand && (blocks.length > 0 ? activeBand.name : `lap ${laps.indexOf(activeBand) + 1}`)
  const activeX = active ? xFor(active.t) : 0
  const tooltipRight = activeX > WIDTH * 0.6

  return (
    <div className="progression-chart club-stream-chart">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${WIDTH} ${height}`}
        className="progression-chart-svg club-stream-svg"
        role="img"
        aria-label={hasHr ? 'Speed and heart rate across the session' : 'Speed across the session'}
        onPointerDown={handlePointerMove}
        onPointerMove={handlePointerMove}
        // A finger "leaves" as it lifts: keep the readout up after a tap.
        onPointerLeave={(e) => { if (e.pointerType !== 'touch') setActiveSec(null) }}
        onTouchMove={handlePointerMove}
      >
        {bands.map((l, i) => {
          const x1 = xFor(l.startSec)
          const x2 = xFor(l.endSec)
          return (
            <g key={l.startSec}>
              {blocks.length > 0 ? (
                // Inset so neighbouring blocks of one kind stay apart.
                <rect x={x1 + 0.6} y={speedTop} width={Math.max(0, x2 - x1 - 1.2)} height={plotBottom - speedTop} className={`club-block-band club-block-${l.kind}`} />
              ) : i % 2 === 0 && (
                <rect x={x1} y={speedTop} width={x2 - x1} height={plotBottom - speedTop} className="season-band" />
              )}
              {x2 - x1 >= MIN_LABEL_WIDTH && (
                <text x={(x1 + x2) / 2} y={speedTop - 6} className="chart-tick-label" textAnchor="middle">{i + 1}</text>
              )}
            </g>
          )
        })}

        <text x={WIDTH - PAD_RIGHT} y={speedTop + 10} className="club-stream-panel-label" textAnchor="end">Speed, m/s</text>
        <ChartGridLines ticks={spdTicks} y={ySpd} x1={PAD_LEFT} x2={WIDTH - PAD_RIGHT} />
        <line x1={PAD_LEFT} x2={WIDTH - PAD_RIGHT} y1={ySpd(HIGH_SPEED_MPS)} y2={ySpd(HIGH_SPEED_MPS)} className="club-stream-threshold" />
        {runs.map((run, i) =>
          run.length > 1 ? <path key={i} d={path(run, (p) => ySpd(p.spd))} className="chart-line club-stream-line" /> : null,
        )}

        {hasHr && (
          <>
            <text x={PAD_LEFT} y={hrTop - 6} className="club-stream-panel-label">Heart rate, bpm</text>
            <ChartGridLines ticks={hrTicks} y={yHr} x1={PAD_LEFT} x2={WIDTH - PAD_RIGHT} />
            {hrLines.map((run, i) =>
              run.length > 1 ? <path key={i} d={path(run, (p) => yHr(clampHr(p.hr)))} className="chart-line club-stream-line" /> : null,
            )}
          </>
        )}

        {minuteTicks.map((m) => (
          <text key={m} x={xFor(m * 60)} y={height - 6} className="chart-tick-label" textAnchor={m === 0 ? 'start' : 'middle'}>
            {m === 0 ? '0' : `${m}m`}
          </text>
        ))}

        {active && (
          <>
            <line x1={activeX} x2={activeX} y1={speedTop} y2={plotBottom} className="chart-crosshair" />
            <circle cx={activeX} cy={ySpd(active.spd)} r="3.5" className="chart-marker" />
            {active.hr != null && hasHr && <circle cx={activeX} cy={yHr(clampHr(active.hr))} r="3.5" className="chart-marker" />}
          </>
        )}
      </svg>

      {active && (
        <div
          className="chart-tooltip"
          style={{ left: `${(activeX / WIDTH) * 100}%`, transform: tooltipRight ? 'translateX(-100%)' : 'none' }}
        >
          <strong>{active.spd.toFixed(1)} m/s{active.hr != null ? ` · ${Math.round(active.hr)} bpm` : ''}</strong>
          <span>{formatElapsed(active.t)}{activeLabel ? ` · ${activeLabel}` : ''}</span>
        </div>
      )}

      <span className="trend-chart-caption">
        Speed is the peak of a few-second average in each slice of the session, so short sprints still show; the dashed line is the {HIGH_SPEED_MPS} m/s high-speed threshold.
        {hasHr ? ' Heart rate is wrist optical, averaged over the same slices.' : ' No heart-rate stream has synced for this session.'}
        {blocks.length > 0 ? ' Numbered bands are your watch blocks; the coloured ones are gameplay.' : laps.length > 0 ? ' Shaded bands are your laps.' : ''}
      </span>
    </div>
  )
}
