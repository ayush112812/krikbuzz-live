import type { LiveScore, PublicBall } from '@krikbuzz/shared'
import { useEffect, useRef, useState } from 'react'
import { Chat } from './Chat.js'
import { Ask } from './Ask.js'
import { Recaps } from './Recaps.js'
import { Ground } from './Ground.js'
import { useLiveMatch, type Match } from './live.js'
import { Feed, Outcome, Line } from './Feed.js'
import { Predict, type AccountActions } from './Predict.js'

function ThisOver({ match: { score, recent } }: { match: Match }) {
  const balls = recent.filter((b) => b.innings === score.innings && b.over === score.currentOver)
  const remaining = 6 - balls.filter((b) => b.isLegal).length
  return (
    <div className="over-row">
      <div>
        <h2 className="font-semibold">Over {score.currentOver}</h2>
        {score.freeHit && <p className="text-xs font-semibold text-lime-200">Free hit</p>}
      </div>
      <ol className="flex flex-wrap gap-1.5" aria-label="This over">
        {balls.map((ball) => (
          <li key={ball.seq}>
            <Outcome ball={ball} />
          </li>
        ))}
        {Array.from({ length: remaining }, (_, index) => (
          <li key={'next' + index} aria-hidden="true" className="marker empty" />
        ))}
      </ol>
    </div>
  )
}

function Summary({ match }: { match: Match }) {
  const { score } = match
  return (
    <section className="score-box" aria-label="Score">
      <div className="relative isolate overflow-hidden px-4 pt-5 pb-5 sm:p-6">
        <Ground />
        <h2 className="flex items-center gap-2 text-xl font-bold tracking-tight">
          {score.battingTeam}
          <span className="border-l border-emerald-100/40 pl-2 text-sm font-medium tracking-normal text-emerald-50/90">
            {score.innings === 1 ? '1st' : '2nd'} innings
          </span>
        </h2>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-3">
          <strong
            className="score"
            aria-label={score.runs + ' runs for ' + score.wickets + ' wickets'}
          >
            {score.runs}/{score.wickets}
          </strong>
          <span className="text-base font-semibold">
            <span className="text-xl font-bold">{score.overs}</span> ov
          </span>
        </div>
        <p className="mt-2 text-sm font-medium text-emerald-50">
          Run rate <strong className="ml-1 text-white">{score.runRate.toFixed(2)}</strong>
        </p>
      </div>
      {score.target !== null && (
        <div className="chase">
          <p className="font-bold">
            {score.runsNeeded} {score.runsNeeded === 1 ? 'run' : 'runs'} needed from{' '}
            {score.ballsRemaining} {score.ballsRemaining === 1 ? 'ball' : 'balls'}
          </p>
          <p className="text-sm">
            Target {score.target} <span aria-hidden="true">·</span> Required rate{' '}
            {score.requiredRunRate?.toFixed(2)}
          </p>
        </div>
      )}
      <ThisOver match={match} />
    </section>
  )
}

function Players({ score }: { score: LiveScore }) {
  const bowler = score.bowling
  return (
    <section aria-label="At the crease" className="figures">
      <table aria-label="Batting">
        <thead>
          <tr>
            <th>Batter</th>
            <th abbr="Runs">R</th>
            <th abbr="Balls">B</th>
            <th>4s</th>
            <th>6s</th>
            <th abbr="Strike rate">SR</th>
          </tr>
        </thead>
        <tbody>
          {score.batters.map((b) => (
            <tr key={b.player}>
              <th scope="row">
                {b.player}
                {b.player === score.striker && (
                  <>
                    <span aria-hidden="true" className="text-emerald-700">
                      {' '}
                      *
                    </span>
                    <span className="sr-only"> on strike</span>
                  </>
                )}
              </th>
              <td className="font-bold">{b.runs}</td>
              <td>{b.ballsFaced}</td>
              <td>{b.fours}</td>
              <td>{b.sixes}</td>
              <td>{b.strikeRate.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table aria-label="Bowling">
        <thead>
          <tr>
            <th>Bowler</th>
            <th abbr="Overs">O</th>
            <th abbr="Maidens">M</th>
            <th abbr="Runs">R</th>
            <th abbr="Wickets">W</th>
            <th abbr="Economy">Econ</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">{bowler.player}</th>
            <td>{bowler.overs}</td>
            <td>{bowler.maidens}</td>
            <td>{bowler.runs}</td>
            <td className="font-bold">{bowler.wickets}</td>
            <td>{bowler.economy.toFixed(2)}</td>
          </tr>
        </tbody>
      </table>
    </section>
  )
}

function LastDelivery({ ball }: { ball: PublicBall }) {
  return (
    <p className="text-sm">
      Final ball · {ball.bowler} to {ball.batter} · {ball.eventLabel} · {ball.score.runs}/
      {ball.score.wickets}
    </p>
  )
}

export function Scoreboard(account: AccountActions) {
  const {
    match,
    phase,
    retry,
    announcement,
    board,
    connection,
    chat,
    chatThrough,
    commentary,
    recap,
  } = useLiveMatch()
  const [view, setView] = useState<'Live' | 'Predict' | 'Chat' | 'Ask'>('Live')
  const asking = view === 'Ask'
  const predicting = view === 'Predict'
  const chatting = view === 'Chat'
  const [seen, setSeen] = useState<number | null>(null)
  const newest = Math.max(chatThrough, chat.at(-1)?.position ?? 0)
  useEffect(() => {
    if (chatting) setSeen(newest)
  }, [chatting, newest])
  const live = phase === 'Live'
  const summary = useRef<HTMLDivElement>(null)
  const [compact, setCompact] = useState(false)
  const loaded = Boolean(match)
  useEffect(() => {
    if (!summary.current) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry) setCompact(!entry.isIntersecting && entry.boundingClientRect.top < 0)
      },
      { rootMargin: '-70px 0px 0px' },
    )
    observer.observe(summary.current)
    return () => observer.disconnect()
  }, [loaded])
  if (!match)
    return (
      <main className="page py-12 text-center">
        <h1 className="text-2xl font-bold">Match centre</h1>
        <p role="status" className="my-3">
          {phase === 'Loading'
            ? 'Loading scorecard…'
            : 'Unable to reach the match. Retrying automatically.'}
        </p>
        {phase !== 'Loading' && (
          <button className="primary max-w-40" onClick={retry}>
            Try again
          </button>
        )}
      </main>
    )
  const { score, previous, finalBall } = match
  return (
    <main className={chatting ? 'page tabular-nums chatting' : 'page tabular-nums'}>
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {!asking && announcement}
      </p>
      <div className="match-heading">
        <div>
          <p className="text-xs font-bold tracking-wider text-emerald-800 uppercase">
            T20 · Game {score.gameId}
          </p>
          <h1
            className={
              compact
                ? 'sr-only'
                : 'mt-1 text-[clamp(1.25rem,6vw,2rem)] leading-tight font-bold tracking-tight'
            }
          >
            {match.title}
          </h1>
          {compact && (
            <p className="mt-1 font-semibold">
              {score.battingTeam} {score.runs}/{score.wickets} · {score.overs} ov
            </p>
          )}
        </div>
        <p role="status" aria-label="Match connection" className={live ? 'status live' : 'status'}>
          {phase}
        </p>
      </div>
      {phase === 'Recovering' && <p className="mb-3 text-sm">Checking missed deliveries…</p>}
      {!live && phase !== 'Connecting' && phase !== 'Waiting' && phase !== 'Recovering' && (
        <div className="mb-3 flex items-center justify-between gap-3 rounded-xl bg-amber-100 px-4 text-sm text-amber-950">
          <p>Last known score. Retrying automatically.</p>
          <button className="min-h-11 shrink-0 font-bold underline" onClick={retry}>
            Retry now
          </button>
        </div>
      )}
      <nav className="match-nav" aria-label="Match views">
        <button aria-pressed={view === 'Live'} onClick={() => setView('Live')}>
          Live
        </button>
        <button aria-pressed={predicting} onClick={() => setView('Predict')}>
          Predict
        </button>
        <button aria-pressed={chatting} onClick={() => setView('Chat')}>
          Chat
          {!chatting && newest > (seen ?? 0) && (
            <span aria-label="New messages" className="chat-dot" role="img" />
          )}
        </button>
        <button aria-pressed={asking} onClick={() => setView('Ask')}>
          Ask
        </button>
      </nav>
      <div
        className={
          asking ? 'match-body asking' : predicting ? 'match-body predicting' : 'match-body'
        }
      >
        <div>
          <div ref={summary}>
            <Summary match={match} />
          </div>
          <Players score={score} />
          <Recaps
            connection={connection}
            gameId={score.gameId}
            innings={score.innings}
            update={recap}
            through={match.seq}
          />
          {previous && (
            <section className="mt-4 px-1 text-sm text-slate-700" aria-label="Previous result">
              <p className="font-semibold">
                Game {previous.gameId} · {previous.result}
              </p>
              {finalBall && (
                <>
                  <LastDelivery ball={finalBall} />
                  <Line ball={finalBall} commentary={commentary} />
                </>
              )}
            </section>
          )}
        </div>
        <Feed match={match} commentary={commentary} />
        <Ask key="demo" matchId="demo" active={asking} connected={live || phase === 'Waiting'} />
        {(chatting || seen !== null) && (
          <Chat
            {...account}
            active={chatting}
            connection={connection}
            connected={live || phase === 'Waiting'}
            gameId={score.gameId}
            events={chat}
            through={chatThrough}
          />
        )}

        {predicting && (
          <Predict
            key={score.gameId + '-' + (account.session?.user.id ?? 'guest')}
            {...account}
            match={match}
            connected={live || phase === 'Waiting'}
            connection={connection}
            event={board}
          />
        )}
      </div>
    </main>
  )
}
