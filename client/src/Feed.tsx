import { memo, useEffect, useRef, useState } from 'react'
import { useStore } from 'zustand'
import type { CommentaryStore } from './commentary.js'
import type { PublicBall } from '@krikbuzz/shared'
import type { Match } from './live.js'
import { deliveryLabel } from './over.js'

const extras = { wide: 'wide', noBall: 'no-ball', bye: 'bye', legBye: 'leg bye' }
export const dismissals = { runOut: 'run out', lbw: 'lbw', bowled: 'bowled', caught: 'caught' }

export function outcomeLabel(ball: PublicBall) {
  if (ball.wicketType) return 'Wicket · ' + ball.dismissedPlayer + ' ' + dismissals[ball.wicketType]
  const runs = ball.totalRuns + (ball.totalRuns === 1 ? ' run' : ' runs')
  if (ball.extrasType) {
    const boundary = ball.boundaryType ? ' + ' + ball.boundaryType : ''
    return runs + ' · ' + extras[ball.extrasType] + boundary
  }
  if (ball.boundaryType) return ball.boundaryType === 'four' ? 'Four' : 'Six'
  return ball.totalRuns ? runs : 'Dot ball'
}

export function Outcome({ ball }: { ball: PublicBall }) {
  const kind = ball.isWicket ? 'wicket' : ball.extrasType ? 'extra' : (ball.boundaryType ?? '')
  const label =
    ball.extrasType && ball.totalRuns > 1
      ? ball.totalRuns + ' runs on a ' + extras[ball.extrasType]
      : outcomeLabel(ball)
  return (
    <span className={'marker ' + kind} title={label} role="img" aria-label={label}>
      {ball.eventLabel}
    </span>
  )
}

type LineProps = { ball: PublicBall; commentary: CommentaryStore }
export function Line({ ball, commentary }: LineProps) {
  const event = useStore(commentary.lines, (lines) => lines.get(ball.seq))
  const pending = ball.commentaryStatus !== 'ready'
  useEffect(
    () => (pending ? commentary.track(ball.seq) : undefined),
    [pending, commentary, ball.seq],
  )
  const current = pending && event ? event : ball
  const ready = current.commentaryStatus === 'ready' && current.commentary
  return (
    <span className={'commentary ' + (ready ? 'text-slate-800' : 'text-slate-500')}>
      {ready ? (
        <>
          <span className="sr-only">AI commentary. </span>
          <b aria-hidden="true" className="ai-label">
            AI
          </b>
          {ready}
        </>
      ) : current.commentaryStatus === 'failed' ? (
        'Commentary unavailable'
      ) : (
        'Commentary pending'
      )}
    </span>
  )
}

const Entry = memo(function Entry({ ball, commentary }: LineProps) {
  const { score } = ball
  return (
    <li className="delivery" value={ball.seq}>
      <span className="stamp" title={'Delivery #' + ball.seq}>
        {deliveryLabel(ball)}
        <small>Inn {ball.innings}</small>
        <span className="sr-only">Delivery #{ball.seq}</span>
      </span>
      <Outcome ball={ball} />
      <div className="[overflow-wrap:anywhere]">
        <p className="font-bold">{outcomeLabel(ball)}</p>
        <p className="text-[0.8125rem] text-slate-600">
          {ball.bowler} to {ball.batter}
          {!ball.isLegal && <strong> · Extra delivery</strong>}
          {ball.freeHit && <strong> · Free hit</strong>}
        </p>
        {ball.inningsEnded && (
          <p className="text-xs font-bold text-emerald-800">End of innings {ball.innings}</p>
        )}
      </div>
      <span className="text-sm font-bold">
        {score.runs}/{score.wickets}
      </span>
      <Line ball={ball} commentary={commentary} />
    </li>
  )
})

export const Feed = memo(function Feed({
  match,
  commentary,
}: {
  match: Match
  commentary: CommentaryStore
}) {
  const [paused, setPaused] = useState<{ match: Match; manual: boolean } | null>(null)
  const list = useRef<HTMLOListElement>(null)
  const { recent, score } = paused?.match ?? match

  function resume() {
    list.current?.scrollTo(0, 0)
    setPaused(null)
  }

  return (
    <section className="feed" aria-labelledby="feed-title">
      <div className="feed-header">
        <h2 id="feed-title" className="text-lg font-bold tracking-tight">
          {paused ? (
            <span className="paused-count">
              Feed paused · Game {score.gameId} · {match.seq - paused.match.seq} new
            </span>
          ) : (
            'Ball by ball'
          )}
        </h2>
        <button
          className="flex min-h-11 items-center gap-1.5 text-sm font-semibold text-emerald-800 hover:underline"
          onClick={paused ? resume : () => setPaused({ match, manual: true })}
        >
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
            <path d={paused ? 'M3 1v12l10-6z' : 'M2 1h3v12H2zM9 1h3v12H9z'} />
          </svg>
          {paused ? 'Show latest' : 'Pause feed'}
        </button>
      </div>

      {recent.length ? (
        <ol
          reversed
          ref={list}
          tabIndex={0}
          className={paused ? 'deliveries paused' : 'deliveries'}
          aria-label="Recent deliveries"
          onScroll={(event) => {
            // Freeze the reading window only. The score and resume cursor keep advancing.
            const { scrollTop, clientHeight } = event.currentTarget
            if (!clientHeight) return
            if (scrollTop > 0 && !paused) setPaused({ match, manual: false })
            if (scrollTop <= 0 && paused && !paused.manual) setPaused(null)
          }}
        >
          {recent.toReversed().map((ball) => (
            <Entry key={ball.seq} ball={ball} commentary={commentary} />
          ))}
        </ol>
      ) : (
        <p className="p-6 text-center text-sm text-slate-600">
          Waiting for the first delivery of game {score.gameId}.
        </p>
      )}
    </section>
  )
})
