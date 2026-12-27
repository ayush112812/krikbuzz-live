import { useEffect, useLayoutEffect, useRef, useState } from 'react'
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
  const [historyOpen, setHistoryOpen] = useState(false)
  const [latest, setLatest] = useState<InningsSummary[]>([])
  const pendingNavigation = useRef(false)
  const first = useRef<HTMLElement>(null)
  const fallback = useRef<HTMLDivElement>(null)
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
  const merge = (rows: InningsSummary[], includeNew: boolean) => {
    const merged = rows.map((s) =>
      s.status !== 'ready' &&
      s.finalSeq === update?.finalSeq &&
      s.gameId === update.gameId &&
      s.innings === update.innings
        ? update
        : s,
    )
    if (update && includeNew && !merged.some((s) => s.finalSeq === update.finalSeq))
      merged.push(update)
    return merged
      .filter((s) => s.finalSeq <= through)
      .sort((a, b) => b.finalSeq - a.finalSeq)
      .slice(0, 8)
  }
  const visible = merge(page, !before)
  const current = (before ? merge(latest, true) : visible).filter((s) => s.gameId === gameId)
  const history = visible.filter((s) => s.gameId < gameId)
  function navigate(cursor?: number) {
    if (cursor && !before) setLatest(current)
    pendingNavigation.current = true
    setLoading(true)
    fail(false)
    setPage([])
    older(cursor)
  }
  // Only a page choice should move focus. Live corrections and polling
  // must leave the reader in place, even inside an open disclosure.
  useLayoutEffect(() => {
    if (!active) pendingNavigation.current = false
    if (!pendingNavigation.current || loading) return
    pendingNavigation.current = false
    const node = first.current ?? fallback.current
    node?.focus({ preventScroll: true })
    node?.scrollIntoView({ block: 'start' })
  }, [active, loading])
  function article(s: InningsSummary) {
    const target = before ? history[0] : (current[0] ?? history[0])
    return (
      <article
        ref={s === target ? first : null}
        tabIndex={-1}
        className="border-t border-slate-200 py-4 wrap-anywhere"
        key={s.finalSeq}
      >
        <p className="text-xs text-slate-600">
          Game {s.gameId} · Innings {s.innings}
        </p>
        <h3 className="my-1 text-base font-bold">
          {s.battingTeam} {s.runs}/{s.wickets} · {s.overs} ov
        </h3>
        {s.status === 'ready' ? (
          <>
            <p className="mb-2 font-semibold text-emerald-800">AI summary</p>
            <p>{s.summary}</p>
            <h4 className="mt-3 font-bold">Three highlights</h4>
            <ol aria-label="Three highlights" className="highlights list-decimal pl-5">
              {s.highlights.map((h) => (
                <li key={h.text}>{h.text}</li>
              ))}
            </ol>
          </>
        ) : (
          <p role="status">{labels[s.status]}</p>
        )}
        <details className="text-sm">
          <summary>Delivery evidence</summary>
          <p>
            Final ball <b className="whitespace-nowrap">#{s.finalSeq}</b>
          </p>
          {s.highlights?.map((h, i) => (
            <p key={h.text}>
              Highlight {i + 1}{' '}
              <b className="whitespace-nowrap">
                #{h.from}
                {h.through !== h.from ? '–#' + h.through : ''}
              </b>
            </p>
          ))}
        </details>
      </article>
    )
  }
  const content = (
    <>
      {current.map(article)}
      <div tabIndex={-1} ref={fallback}>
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
        {!loading && !error && !before && !current.length && (
          <p className="pb-4">Recaps appear after each innings.</p>
        )}
        {(history.length > 0 || before !== undefined) && (
          <details open={historyOpen} onToggle={(e) => setHistoryOpen(e.currentTarget.open)}>
            <summary>Previous games</summary>
            {!loading && !error && !history.length && <p>No earlier innings.</p>}
            <div className="past-recaps">{history.map(article)}</div>
            {before && (
              <button className="min-h-11 pr-4 font-semibold underline" onClick={() => navigate()}>
                Latest innings
              </button>
            )}
            {visible.length === 8 && (
              <button
                className="min-h-11 font-semibold underline"
                onClick={() => navigate(visible.at(-1)!.finalSeq)}
              >
                Earlier innings
              </button>
            )}
          </details>
        )}
      </div>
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
