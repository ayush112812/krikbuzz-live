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
}: {
  connection: number
  gameId: number
  innings: number
  update: InningsSummary | null
  through: number
}) {
  const [page, setPage] = useState<InningsSummary[]>([])
  const [before, older] = useState<number>()
  const [error, fail] = useState(false)
  const [reload, retry] = useState(0)
  useEffect(() => {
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
        loading = false
      }
    }
    void read()
    const timer = setInterval(read, 30000)
    return () => {
      controller.abort()
      clearInterval(timer)
    }
  }, [gameId, innings, connection, before, reload, update])
  const merged = page.map((s) => (s.finalSeq === update?.finalSeq ? update : s))
  if (update && !before && !merged.some((s) => s.finalSeq === update.finalSeq)) merged.push(update)
  const visible = merged
    .filter((s) => s.finalSeq <= through)
    .sort((a, b) => b.finalSeq - a.finalSeq)
    .slice(0, 8)
  return (
    <details className="mt-4 rounded-xl border border-emerald-900/15 bg-white px-4 text-sm text-slate-800">
      <summary className="cursor-pointer py-4 font-bold text-emerald-900">Innings recaps</summary>
      {error && (
        <p role="status">
          Couldn’t refresh recaps.{' '}
          <button className="min-h-11 underline" onClick={() => retry(reload + 1)}>
            Retry
          </button>
        </p>
      )}
      {!error && !visible.length && (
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
              <ol aria-label="Three highlights" className="mt-3 list-decimal space-y-2 pl-5">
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
            setPage([])
            older(visible.at(-1)!.finalSeq)
          }}
        >
          Earlier innings
        </button>
      )}
    </details>
  )
}
