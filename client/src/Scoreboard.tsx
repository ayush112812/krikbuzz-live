import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Chat } from './Chat.js'
import { Ask } from './Ask.js'
import { Recaps } from './Recaps.js'
import { Ground } from './Ground.js'
import { Figures, Scorecard } from './Scorecard.js'
import type { useLiveMatch, Match } from './live.js'
import { Feed, Outcome, Line, outcomeLabel } from './Feed.js'
import { displayOver } from './over.js'
import { Predict, type AccountActions } from './Predict.js'

const views = ['Live', 'Scorecard', 'Predict', 'Chat', 'Ask'] as const
const savedTime = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
})
type View = (typeof views)[number]
const icons = {
  Live: 'M2 12h5l3-8 4 16 3-8h5',
  Scorecard: 'M3 4h18v16H3z M3 9h18M3 14h18M10 9v11',
  Predict: 'M20 12a8 8 0 1 1-8-8M16 12a4 4 0 1 1-4-4M12 12l9-9m-4 0v4h4',
  Chat: 'M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H10l-6 4v-4H3V5a1 1 0 0 1 1-1z M8 9h8M8 13h5',
  Ask: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M9 9a3 3 0 1 1 4 3c-1 .4-1 1-1 2m0 3v.2',
}
const Summary = memo(function Summary({ match, phase }: { match: Match; phase: string }) {
  const { score, recent, title, finalBall } = match
  const ball = recent.at(-1) ?? finalBall
  return (
    <div className="score-box">
      <div className="page stage">
        <Ground />
        <div className="match-heading">
          <h1>{title}</h1>
          <span>T20 · Game {score.gameId}</span>
          <p
            role="status"
            aria-label="Match connection"
            className={phase === 'Live' ? 'status live' : 'status'}
          >
            {phase}
          </p>
        </div>
        <section className="numbers" aria-label="Score">
          <div className="score-line">
            <h2>
              {score.battingTeam}{' '}
              <span>batting · {score.innings === 1 ? '1st' : '2nd'} innings</span>
            </h2>
            <div>
              <strong
                className="score"
                aria-label={score.runs + ' runs for ' + score.wickets + ' wickets'}
              >
                {score.runs}/{score.wickets}
              </strong>
              <span>{score.overs} ov</span>
            </div>
          </div>
          <div className="rates">
            <span>
              Run rate <b>{score.runRate.toFixed(2)}</b>
            </span>
            {score.target !== null && (
              <>
                <span>
                  Target <b>{score.target}</b>
                </span>
                <span>
                  Required rate <b>{score.requiredRunRate?.toFixed(2)}</b>
                </span>
              </>
            )}
          </div>
          {score.target !== null && (
            <p className="chase">
              {score.runsNeeded} {score.runsNeeded === 1 ? 'run' : 'runs'} needed from{' '}
              {score.ballsRemaining} {score.ballsRemaining === 1 ? 'ball' : 'balls'}
            </p>
          )}
        </section>
      </div>
      {ball && (
        <div className="ticker">
          <p className="page">
            <span>
              {ball.gameEnded
                ? 'Game ' + ball.gameId
                : ball.inningsEnded
                  ? 'Innings ' + ball.innings
                  : 'Last ball'}
            </span>
            <Outcome key={ball.seq} ball={ball} />
            <span>
              <b>{outcomeLabel(ball)}</b> · {ball.bowler} to {ball.batter}
              {ball.inningsEnded && ' · ' + ball.score.runs + '/' + ball.score.wickets}
            </span>
          </p>
        </div>
      )}
    </div>
  )
})

const Crease = memo(function Crease({ match }: { match: Match }) {
  const { score, recent, cards } = match
  const { balls, total, over, remaining, complete } = displayOver(score, recent)
  return (
    <section className="figures" aria-label="At the crease">
      <div className="over-row">
        <h2>
          Over {over} {score.freeHit && <strong>Free hit</strong>}
        </h2>
        <ol aria-label="This over">
          {balls.map((ball) => (
            <li key={ball.seq}>
              <Outcome ball={ball} />
            </li>
          ))}
          {Array.from({ length: remaining }, (_, index) => (
            <li key={'next' + index} aria-hidden="true" className="marker empty" />
          ))}
        </ol>
        <div className="over-meta">
          <span>
            {complete
              ? 'Over complete'
              : remaining === 1
                ? '1 ball left'
                : remaining + ' balls left'}
          </span>{' '}
          <b>
            {total} {total === 1 ? 'run' : 'runs'}
          </b>
        </div>
      </div>
      <Figures card={cards.at(-1)!} />
    </section>
  )
})

export function Scoreboard({
  live,
  connected,
  ...account
}: AccountActions & {
  live: ReturnType<typeof useLiveMatch>
  connected: boolean
}) {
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
    saved,
    shellReady,
    restored,
  } = live
  const [chosen, setView] = useState<View>()
  const view = chosen ?? (restored && !connection && phase === 'Offline' ? 'Scorecard' : 'Live')
  useEffect(() => {
    if (!chosen && view === 'Scorecard') setView('Scorecard')
  }, [chosen, view])
  const [selection, select] = useState<{ gameId: number; innings: number | null }>()
  const [visited, setVisited] = useState({ Chat: false, Predict: false })
  const [seen, setSeen] = useState(0)
  const newest = Math.max(chatThrough, chat.at(-1)?.position ?? 0)
  const chatting = view === 'Chat'
  const predicting = view === 'Predict'
  const detailed = view === 'Scorecard'
  useEffect(() => {
    if (chatting) setSeen(newest)
  }, [chatting, newest])
  const heading = useRef<HTMLDivElement>(null)
  const [compact, setCompact] = useState(false)
  const loaded = !!match
  useEffect(() => {
    if (!heading.current) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) setCompact(entry.boundingClientRect.top < 0 && !entry.isIntersecting)
    })
    observer.observe(heading.current.querySelector('.score-line')!)
    return () => observer.disconnect()
  }, [loaded])
  const positions = useRef<Partial<Record<View, number>>>({})
  function switchTo(next: View) {
    if (view === next) return
    positions.current[view] = window.scrollY
    if (next === 'Chat' || next === 'Predict') setVisited((prev) => ({ ...prev, [next]: true }))
    setView(next)
  }
  useLayoutEffect(() => {
    window.scrollTo(0, positions.current[view] ?? 0)
  }, [view])
  if (!match)
    return (
      <main className="page py-12 text-center">
        <h1 className="text-2xl font-bold">Match centre</h1>
        <p role="status" className="my-3">
          {phase === 'Loading'
            ? 'Loading scorecard…'
            : phase === 'Offline' || shellReady
              ? 'Offline · No saved scorecard. Visit online to save this match. Retrying automatically.'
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
  const savedAt = saved?.seq === match.seq ? saved.at : null
  return (
    <main className={'tabular-nums centre view-' + view}>
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {view === 'Live' && announcement}
      </p>
      <div ref={heading}>
        <Summary match={match} phase={phase} />
      </div>
      <div className="dock">
        <nav className="match-nav page" aria-label="Match views">
          {views.map((name) => (
            <button
              key={name}
              aria-label={name}
              aria-description={
                name === 'Chat' && !chatting && newest > seen ? 'New messages' : undefined
              }
              aria-pressed={view === name}
              onClick={() => switchTo(name)}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="19"
                height="19"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinejoin="round"
                strokeLinecap="round"
              >
                <path d={icons[name]} />
              </svg>
              {name}
              {name === 'Chat' && !chatting && newest > seen && (
                <span role="img" aria-label="New messages" className="chat-dot" />
              )}
            </button>
          ))}
        </nav>
        {compact && (
          <div className="strip" aria-hidden="true">
            <div className="page">
              <b>
                {score.battingTeam} {score.runs}/{score.wickets} · {score.overs} ov
              </b>
              <span>{phase}</span>
            </div>
          </div>
        )}
      </div>
      {connected && shellReady && saved && (
        <p className="page pt-2 text-xs font-semibold text-emerald-800" role="status">
          Scorecard available offline
        </p>
      )}
      {!connected && (phase !== 'Connecting' || restored) && (
        <div className="notice">
          <div className="page">
            <div className="py-2">
              <p className="saved-score">
                {savedAt ? (
                  <span>
                    Saved <time dateTime={savedAt}>{savedTime.format(new Date(savedAt))}</time>
                  </span>
                ) : (
                  <span>Last known score</span>
                )}
                <b>
                  Game {score.gameId} · #{match.seq}
                </b>
              </p>
              <p role="status">
                {phase === 'Recovering' ? 'Checking missed deliveries…' : 'Retrying automatically.'}{' '}
                Submissions paused.
              </p>
            </div>
            {phase !== 'Recovering' && (
              <button className="min-h-11 shrink-0 font-bold underline" onClick={retry}>
                Retry now
              </button>
            )}
          </div>
        </div>
      )}
      <div className="match-body page">
        <div className="context">
          {detailed ? (
            <Scorecard
              cards={match.cards}
              selected={selection?.gameId === score.gameId ? selection.innings : null}
              select={(innings) => select({ gameId: score.gameId, innings })}
            />
          ) : (
            <Crease match={match} />
          )}
          {previous && (
            <section className="result" aria-label="Previous result">
              <h2>
                Previous result · Game {previous.gameId} · {previous.result}
              </h2>
              {finalBall && (
                <>
                  <p>
                    Final ball · {finalBall.bowler} to {finalBall.batter} · {finalBall.eventLabel} ·{' '}
                    {finalBall.score.runs}/{finalBall.score.wickets}
                  </p>
                  <Line ball={finalBall} commentary={commentary} />
                </>
              )}
            </section>
          )}
        </div>
        <div className="history" hidden={!detailed && view !== 'Live'}>
          <Recaps
            recent={match.recent}
            visible={detailed || view === 'Live'}
            connection={connection}
            gameId={score.gameId}
            innings={score.innings}
            update={recap}
            through={match.seq}
            expanded={detailed}
          />
        </div>
        <Feed match={match} commentary={commentary} />
        <Ask matchId="demo" gameId={score.gameId} active={view === 'Ask'} connected={connected} />
        {visited.Chat && (
          <Chat
            {...account}
            active={chatting}
            connection={connection}
            connected={connected}
            gameId={score.gameId}
            events={chat}
            through={chatThrough}
          />
        )}
        {visited.Predict && (
          <Predict
            key={score.gameId + '-' + (account.session?.user.id ?? 'guest')}
            {...account}
            active={predicting}
            match={match}
            connected={connected}
            connection={connection}
            event={board}
          />
        )}
      </div>
    </main>
  )
}
