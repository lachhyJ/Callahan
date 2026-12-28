import { useState } from 'react'
import { restAudioDiagnostics } from '../audio'

// Temporary: native rest-audio event diary, shown at the foot of the workout page so a
// backgrounded rest can be read back without Xcode. Remove with the plugin's
// Diary section once the ducking behaviour is settled.
export default function AudioDiary() {
  const [audioDiary, setAudioDiary] = useState(null)
  const [logCopied, setLogCopied] = useState(false)

  return (
    <div className="audio-diary">
      {/* Copy and Clear sit on the same row as the button that opens the log,
          so they stay in reach at the foot of the page instead of below a
          log that can run to hundreds of lines. */}
      <div className="audio-diary-actions">
        <button
          type="button"
          className="rest-alert-test-link"
          onClick={() => (audioDiary ? setAudioDiary(null) : restAudioDiagnostics().then(setAudioDiary))}
        >
          {audioDiary ? 'Hide log' : 'Audio log'}
        </button>
        {audioDiary && (
          <>
            <button
              type="button"
              className="rest-alert-test-link"
              onClick={async () => {
                // The failing rests need to be read back later, off-device —
                // selecting a scrolling <pre> on a phone mid-workout isn't
                // practical. Copy the whole diary plus the live state footer.
                const text = [
                  ...(audioDiary.diary ?? []),
                  `--- keepAlive ${audioDiary.keepAlivePlaying ? 'playing' : 'stopped'}`
                    + ` · session ${audioDiary.sessionActive ? 'active' : 'inactive'}`
                    + ` · armedEndAt ${audioDiary.armedEndAt ?? 'none'}`,
                ].join('\n')
                try {
                  await navigator.clipboard.writeText(text)
                  setLogCopied(true)
                  setTimeout(() => setLogCopied(false), 1500)
                } catch {
                  /* clipboard blocked — the <pre> below is still selectable */
                }
              }}
            >
              {logCopied ? 'Copied' : 'Copy log'}
            </button>
            {/* Destructive and irreversible (wipes the diary the Copy log button
                reads from), so it gets its own class rather than sharing
                rest-alert-test-link's plain-text-link look — a mis-tap here
                costs the very log you were about to copy off the phone. */}
            <button
              type="button"
              className="rest-alert-test-link audio-diary-clear"
              onClick={() => restAudioDiagnostics({ clear: true }).then(() => setAudioDiary(null))}
            >
              Clear log
            </button>
          </>
        )}
      </div>
      {audioDiary && (
        <pre>
          {[
            (audioDiary.diary ?? []).join('\n') || '(empty)',
            `--- keepAlive ${audioDiary.keepAlivePlaying ? 'playing' : 'stopped'} · session ${audioDiary.sessionActive ? 'active' : 'inactive'}`,
          ].join('\n')}
        </pre>
      )}
    </div>
  )
}
