import { useEffect, useState } from 'react'
import { buildInfoLabel } from '../buildInfo'
import { getNativeStatus, nativeBuildTag } from '../nativeInfo'
import { connectWatch, getWatchName } from '../watchLink'

// Diagnostic only — which deploy the webview is running, and (native shell
// only) which git branch/commit Xcode actually built. Tucked at the bottom
// of the Dashboard rather than the TopBar: useful when you go looking for
// it, not something that needs to compete for attention on every screen.
export default function BuildFooter() {
  const [nativeStatus, setNativeStatus] = useState(null)

  useEffect(() => { getNativeStatus().then(setNativeStatus) }, [])

  // Re-read on return: the watch is picked over in Garmin Connect.
  const [watch, setWatch] = useState(null)
  useEffect(() => {
    const read = () => getWatchName().then(setWatch)
    read()
    document.addEventListener('visibilitychange', read)
    return () => document.removeEventListener('visibilitychange', read)
  }, [])

  const web = buildInfoLabel()
  if (!web && !nativeStatus) return null

  return (
    <div className="build-footer section-gap">
      <span className="build-tag">
        {[web && `web: ${web}`, nativeStatus && `ios: ${nativeBuildTag(nativeStatus)}`].filter(Boolean).join(' · ')}
      </span>
      {watch !== null && (
        <button type="button" className="build-tag build-watch" onClick={connectWatch}>
          {watch ? `watch: ${watch}` : 'Connect watch'}
        </button>
      )}
    </div>
  )
}
