import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { summaryPage, type InningsSummary, type PublicBall } from '@krikbuzz/shared'
import { deliveryLabel } from './over.js'

const labels = {
  pending: 'AI summary pending',
  delayed: 'AI summary delayed. Waiting for the service.',
  failed: 'AI summary unavailable. The final score is recorded.',
}

function Claims({ recap, recent }: { recap: InningsSummary; recent: PublicBall[] }) {
  function delivery(seq: number) {
    const ball = recent.find(
      (b) =>
        b.matchId === recap.matchId &&
        b.gameId === recap.gameId &&
        b.innings === recap.innings &&
        b.seq === seq,
    )
    if (!ball) return null
    return ' · ' + deliveryLabel(ball) + (ball.isLegal ? '' : ' (extra delivery)')
  }
  const evidence = useRef<HTMLDetailsElement>(null)
  function reveal(index: number) {
    const panel = evidence.current!
    panel.open = true
    // Resolve inside this innings, even when two claims share a sequence range.
    const row = panel.querySelectorAll<HTMLElement>('[role="group"]')[index]!
    row.focus({ preventScroll: true })
    row.scrollIntoView({ block: 'center' })
  }
  return (
    <>
      {recap.status === 'ready' ? (
        <>
          <p className="mb-2 font-semibold text-emerald-800">AI summary</p>
          <p>{recap.summary}</p>
          <h4 className="mt-3 font-bold">Three highlights</h4>
          <ol aria-label="Three highlights" className="highlights list-decimal pl-5">
            {recap.highlights.map((h, i) => (
              <li key={h.text}>
                <div className="flex items-center justify-between gap-2">
                  <span>{h.text}</span>
                  <button
                    className="size-11 shrink-0 text-emerald-800"
                    aria-label={'Evidence for highlight ' + (i + 1)}
                    onClick={() => reveal(i)}
                  >
                    <svg
                      aria-hidden="true"
                      className="mx-auto"
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    >
                      <circle cx="10" cy="10" r="7" />
                      <path d="m15 15 6 6M7 9h6m-6 3h4" />
                    </svg>
                  </button>
                </div>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p role="status">{labels[recap.status]}</p>
      )}
      <details ref={evidence} className="text-sm">
        <summary>Delivery evidence</summary>
        <div className="proof">
          <h4 className="font-bold">
            Game {recap.gameId} · Innings {recap.innings}
          </h4>
          <p>
            Final delivery <b>#{recap.finalSeq}</b>
            {delivery(recap.finalSeq)}
          </p>
          {recap.highlights?.map((h, i) => (
            <div key={h.text} role="group" aria-label={'Highlight ' + (i + 1)} tabIndex={-1}>
              <p className="font-semibold">
                Highlight {i + 1} · {h.from === h.through ? 'Delivery' : 'Deliveries reviewed'}
              </p>
              <p>{h.text}</p>
              <b>#{h.from}</b>
              {h.through === h.from && delivery(h.from)}
              {h.through !== h.from && (
                <>
                  –<wbr />
                  <b>#{h.through}</b>
                </>
              )}
            </div>
          ))}
        </div>
      </details>
    </>
  )
}

export function Recaps({
  connection,
  recent,
  gameId,
  innings,
  update,
  through,
  expanded,
  visible: shown,
}: {
  connection: number
  recent: PublicBall[]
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
        <Claims recap={s} recent={recent} />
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
