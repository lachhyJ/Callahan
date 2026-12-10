// First half against second half of a block's points, for "did I fade". Null
// under four points; an odd middle point is left out of both.
export function halves(points) {
  if (points.length < 4) return null
  const n = Math.floor(points.length / 2)
  const figures = (group) => {
    const sec = group.reduce((sum, p) => sum + p.durationSec, 0)
    return {
      metresPerMin: Math.round((group.reduce((sum, p) => sum + p.distanceM, 0) / sec) * 60),
      fastPerPoint: Math.round(group.reduce((sum, p) => sum + p.highSpeedM, 0) / group.length),
    }
  }
  return { first: figures(points.slice(0, n)), second: figures(points.slice(-n)) }
}
