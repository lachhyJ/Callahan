import { useCallback, useEffect, useState } from 'react'
import { getWatchTokenStatus, startWatchRebuild } from '../api/client'

// Ready-made request for a Claude Code thread on the Mac: the bake script needs
// the Mac's Keychain and Garmin SDK, so a web page can't run it, but it can hand
// over the words to do it.
const REBUILD_PROMPT =
  'Rebuild the Garmin watch token: run scripts/garmin-watch-token/bake-and-build.sh in Callahan, '
  + 'then tell me when the files in Desktop/Copy to watch are ready to copy to the watch with OpenMTP.'

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

function headline(status) {
  switch (status.state) {
    case 'expired':
      return "Watch token expired: the rest timer is off on the watch."
    case 'expiring':
      return status.daysLeft <= 1
        ? 'Watch token expires tomorrow.'
        : `Watch token expires in ${status.daysLeft} days.`
    case 'awaiting-watch':
      return 'New watch file built. Copy it to the watch (OpenMTP, GARMIN/Apps), then open Callahan on it with your phone connected.'
    default:
      return null
  }
}

// Stays up until the server has heard from the watch with the newest token
// (state "awaiting-watch" outlives the build itself), so it can't be dismissed
// by a rebuild the watch never received. No dismiss button for the same reason.
export default function WatchTokenBanner() {
  const [status, setStatus] = useState(null)
  const [copied, setCopied] = useState(false)
  const [rebuild, setRebuild] = useState({ busy: false, started: false, error: null })

  const refresh = useCallback(() => {
    getWatchTokenStatus().then(setStatus).catch(() => {})
  }, [])

  useEffect(() => {
    refresh()
    const onVisible = () => document.visibilityState === 'visible' && refresh()
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refresh])

  const text = status && headline(status)
  if (!text) return null

  async function copy() {
    if (await copyText(REBUILD_PROMPT)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 3000)
    }
  }

  async function rebuildOnMac() {
    setRebuild({ busy: true, started: false, error: null })
    try {
      await startWatchRebuild()
      setRebuild({ busy: false, started: true, error: null })
    } catch (err) {
      setRebuild({ busy: false, started: false, error: err.message })
    }
  }

  return (
    <div className="push-prompt watch-token-banner" role="status">
      <span>{text}</span>
      {status.state !== 'awaiting-watch' && (
        <>
          <button type="button" className="secondary-btn" onClick={rebuildOnMac} disabled={rebuild.busy || rebuild.started}>
            {rebuild.busy ? 'Asking the Mac…' : rebuild.started ? 'Thread started' : 'Rebuild on Mac'}
          </button>
          <button type="button" className="secondary-btn" onClick={copy}>
            {copied ? 'Copied' : 'Copy prompt'}
          </button>
        </>
      )}
      {rebuild.started && <p>Claude thread starting on the Mac. The link lands in Telegram; it builds the file, then you copy it to the watch.</p>}
      {rebuild.error && <p className="error">{rebuild.error}</p>}
    </div>
  )
}
