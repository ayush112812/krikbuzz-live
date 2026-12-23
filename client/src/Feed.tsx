import { useRef, useState } from 'react'
import type { PublicBall } from '@krikbuzz/shared'
import type { Match } from './live.js'

const extras = { wide: 'wide', noBall: 'no-ball', bye: 'bye', legBye: 'leg bye' }
const dismissals = { runOut: 'run out', lbw: 'lbw', bowled: 'bowled', caught: 'caught' }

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
  return (
    <span className={'marker ' + kind} title={outcomeLabel(ball)}>
      {ball.eventLabel}
    </span>
  )
}

function Entry({ ball }: { ball: PublicBall }) {
  const { score } = ball
  return (
    <li className="delivery" value={ball.seq}>
      <span className="text-center text-sm font-semibold text-slate-600">{ball.overs}</span>
      <Outcome ball={ball} />
      <div className="[overflow-wrap:anywhere]">
        <p className="font-semibold">{outcomeLabel(ball)}</p>
        <p className="text-[0.8125rem] text-slate-600">
          {ball.bowler} to {ball.batter}
        </p>
        {ball.inningsEnded && (
          <p className="text-xs font-bold text-emerald-800">End of innings {ball.innings}</p>
        )}
      </div>
      <span className="text-sm font-semibold">
        {score.runs}/{score.wickets}
      </span>
    </li>
  )
}

export function Feed({ match }: { match: Match }) {
  const [paused, setPaused] = useState<Match | null>(null)
  const list = useRef<HTMLOListElement>(null)
  const { recent, score } = paused ?? match

  function resume() {
    list.current?.scrollTo(0, 0)
    setPaused(null)
  }

  return (
    <section className="feed" aria-labelledby="feed-title">
      <div className="feed-header">
        <h2 id="feed-title" className="text-lg font-bold tracking-tight">
          Ball by ball
        </h2>
        <button
          className="flex min-h-11 items-center gap-1.5 text-sm font-semibold text-emerald-800 hover:underline"
          onClick={paused ? resume : () => setPaused(match)}
        >
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
            <path d={paused ? 'M3 1v12l10-6z' : 'M2 1h3v12H2zM9 1h3v12H9z'} />
          </svg>
          {paused ? 'Show latest' : 'Pause feed'}
        </button>
      </div>
      {paused && (
        <p className="bg-amber-100 px-4 py-2 text-sm text-amber-950">
          Feed paused · Game {score.gameId} · {match.seq - paused.seq} new
        </p>
      )}
      {recent.length ? (
        <ol
          reversed
          ref={list}
          tabIndex={0}
          className="deliveries"
          aria-label="Recent deliveries"
          onScroll={(event) => {
            // Freeze the reading window only. The score and resume cursor keep advancing.
            if (event.currentTarget.scrollTop > 0 && !paused) setPaused(match)
          }}
        >
          {recent.toReversed().map((ball) => (
            <Entry key={ball.seq} ball={ball} />
          ))}
        </ol>
      ) : (
        <p className="p-6 text-center text-sm text-slate-600">
          Waiting for the first delivery of game {score.gameId}.
        </p>
      )}
    </section>
  )
}
