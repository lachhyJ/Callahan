

// The program's warm-up section, as useProgramWarmup hands it over.
export default function WarmupPanel({ warmup }) {
  return (
    <div className="warmup-panel">
      {warmup === null && <p>Loading…</p>}
      {warmup?.error && <p className="error">{warmup.error}</p>}
      {warmup?.html && (
        <div className="program-doc" dangerouslySetInnerHTML={{ __html: warmup.html }} />
      )}
    </div>
  )
}
