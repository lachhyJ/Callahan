import { useEffect, useState } from 'react'
import { getWatchTokenStatus } from '../api/client'
import { buildInfoLabel, watchBuildLabel } from '../buildInfo'
import { getNativeStatus, nativeBuildTag } from '../nativeInfo'
import { connectWatch, getWatchName, onWatchPicked } from '../watchLink'

// Diagnostic only — which deploy the webview is running, and (native shell
// only) which git branch/commit Xcode actually built. Tucked at the bottom
// of the Dashboard rather than the TopBar: useful when you go looking for
// it, not something that needs to compete for attention on every screen.
export default function BuildFooter() {
  const [nativeStatus, setNativeStatus] = useState(null)

  useEffect(() => { getNativeStatus().then(setNativeStatus) }, [])

  // The watch is picked over in Garmin Connect; native says when it is back.
  const [watch, setWatch] = useState(null)
  useEffect(() => {
    const read = () => getWatchName().then(setWatch)
    read()
    return onWatchPicked(read)
  }, [])

  const [watchBuild, setWatchBuild] = useState(null)
  useEffect(() => {
    getWatchTokenStatus().then((s) => setWatchBuild(s?.watchBuild ?? null)).catch(() => {})
  }, [])

  const web = buildInfoLabel()
  const watchApp = watchBuildLabel(watchBuild)
  if (!web && !nativeStatus) return null

  return (
    <div className="build-footer section-gap">
      {watch !== null && (
        <div className="build-watch">
          <button type="button" className="secondary-btn btn-compact" onClick={connectWatch}>
            {watch ? `Watch: ${watch}` : 'Connect watch'}
          </button>
        </div>
      )}
      <span className="build-tag">
        {[web && `web: ${web}`, nativeStatus && `ios: ${nativeBuildTag(nativeStatus)}`].filter(Boolean).join(' · ')}
      </span>
      {watchApp && <span className="build-tag">{watchApp}</span>}
    </div>
  )
}
