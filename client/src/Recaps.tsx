import { useEffect, useState } from 'react'
import { summaryPage, type InningsSummary } from '@krikbuzz/shared'

const labels = {
  pending: 'AI summary pending',
  delayed: 'AI summary delayed. Waiting for the service.',
  failed: 'AI summary unavailable. The final score is recorded.',
}
export function Recaps({
  connection,
  gameId,
  innings,
  update,
  through,
  expanded,
  visible: shown,
}: {
  connection: number
  gameId: number
  innings: number
  update: InningsSummary | null
  visible: boolean
  expanded: boolean
  through: number
}) {
  const [page, setPage] = useState<InningsSummary[]>([])
  const [before, older] = useState<number>()
  const [open, setOpen] = useState(false)
  const active = shown && (expanded || open)
  const [loading, setLoading] = useState(true)
  const [error, fail] = useState(false)
  const [reload, retry] = useState(0)
  useEffect(() => {
    if (!active || !connection) return
    const controller = new AbortController()
    const { signal } = controller
    let loading = false
    async function read() {
      if (loading) return
      loading = true
      try {
        const response = await fetch(
          '/api/matches/demo/summaries' + (before ? '?before=' + before : ''),
          { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) },
        )
        if (!response.ok) throw new Error()
        const { summaries } = summaryPage.parse(await response.json())
        if (!signal.aborted) {
          setPage(summaries.filter((s) => s.matchId === 'demo'))
          fail(false)
        }
      } catch {
        if (!signal.aborted) fail(true)
      } finally {
        if (!signal.aborted) setLoading(false)
        loading = false
      }
    }
    queueMicrotask(() => {
      if (!signal.aborted) void read()
    })
    const timer = setInterval(read, 30000)
    return () => {
      controller.abort()
      clearInterval(timer)
    }
  }, [active, gameId, innings, connection, before, reload, update])
  // A recovered recap may arrive over HTTP after a socket saw the old
  // failure but missed its correction. Ready rows are immutable.
  const merged = page.map((s) =>
    s.status !== 'ready' &&
    s.finalSeq === update?.finalSeq &&
    s.gameId === update.gameId &&
    s.innings === update.innings
      ? update
      : s,
  )
  if (update && !before && !merged.some((s) => s.finalSeq === update.finalSeq)) merged.push(update)
  const visible = merged
    .filter((s) => s.finalSeq <= through)
    .sort((a, b) => b.finalSeq - a.finalSeq)
    .slice(0, 8)
  const content = (
    <>
      {!connection && <p role="status">Connect to load recaps.</p>}
      {!!connection && loading && !error && !visible.length && (
        <p role="status" className="pb-4">
          Loading recaps…
        </p>
      )}
      {error && (
        <p role="status">
          Couldn’t refresh recaps.{' '}
          <button className="min-h-11 underline" onClick={() => retry(reload + 1)}>
            Retry
          </button>
        </p>
      )}
      {!loading && !error && !visible.length && (
        <p className="pb-4">
          {before ? 'No earlier innings.' : 'Recaps appear after each innings.'}
        </p>
      )}
      {visible.map((s) => (
        <article className="border-t border-slate-200 py-4 wrap-anywhere" key={s.finalSeq}>
          <p className="text-xs text-slate-600">
            Game {s.gameId} · Innings {s.innings} · Final #{s.finalSeq}
          </p>
          <h3 className="my-1 text-base font-bold">
            {s.battingTeam} {s.runs}/{s.wickets} · {s.overs} ov
          </h3>
          {s.status === 'ready' ? (
            <>
              <p className="mb-2 font-semibold text-emerald-800">AI summary</p>
              <p>{s.summary}</p>
              <h4 className="mt-3 font-bold">Three highlights</h4>
              <ol aria-label="Three highlights" className="highlights">
                {s.highlights.map((h) => (
                  <li key={h.text}>
                    {h.text}{' '}
                    <span className="text-xs text-slate-600">
                      #{h.from}
                      {h.through !== h.from ? '–#' + h.through : ''}
                    </span>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <p role="status">{labels[s.status]}</p>
          )}
        </article>
      ))}
      {before && (
        <button
          className="min-h-11 pr-4 font-semibold underline"
          onClick={() => {
            setLoading(true)
            setPage([])
            older(undefined)
          }}
        >
          Latest innings
        </button>
      )}
      {visible.length === 8 && (
        <button
          className="min-h-11 font-semibold underline"
          onClick={() => {
            setLoading(true)
            setPage([])
            older(visible.at(-1)!.finalSeq)
          }}
        >
          Earlier innings
        </button>
      )}
    </>
  )
  return expanded ? (
    <section className="recaps" aria-label="Innings recaps">
      <h2 tabIndex={-1} id="recap-title">
        Innings recaps
      </h2>
      {content}
    </section>
  ) : (
    <details className="recaps" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Innings recaps</summary>
      {open && content}
    </details>
  )
}
