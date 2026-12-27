import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  buckets,
  leaderboardResponse,
  prediction,
  type Bucket,
  type Leaderboard,
  type LeaderboardEvent,
  type Prediction,
  type Session,
} from '@krikbuzz/shared'
import type { Match } from './live.js'

export type AccountActions = {
  session: Session | null
  openAccount: () => void
  expire: () => void
}
type Props = AccountActions & {
  match: Match
  event: LeaderboardEvent | null
  connection: number
  active: boolean
  connected: boolean
}
const path = '/api/matches/demo/'
function position(pick: Prediction) {
  return 'Innings ' + pick.innings + ' · Over ' + pick.over
}

// Picks are immutable and settlement is final. A POST doesn't advance the
// ball cursor, so even a GET with the same watermark can predate that pick.
// Scoreboard remounts this view on an account or game change.
function mergePicks(known: Prediction[] = [], incoming: Prediction[] = []) {
  const picks = new Map<string, Prediction>()
  for (const pick of [...known, ...incoming]) {
    const key = [pick.gameId, pick.innings, pick.over].join('-')
    if (!picks.has(key) || pick.status !== 'pending') picks.set(key, pick)
  }
  return [...picks.values()]
    .sort((a, b) => b.gameId - a.gameId || b.innings - a.innings || b.over - a.over)
    .slice(0, 4)
}

function Standings({ board, userId }: { board: Leaderboard; userId: string | undefined }) {
  const mine = board.leaderboard.find((row) => row.userId === userId)
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-1 px-4 py-4 sm:px-6">
        <h2 className="text-lg font-bold tracking-tight">Leaderboard</h2>
        {userId && (
          <p className="text-sm font-semibold text-emerald-800" role="status">
            {mine ? 'You · Rank ' + mine.rank + ' · ' + mine.points + ' pts' : 'You · Unranked'}
          </p>
        )}
      </div>
      {!board.leaderboard.length ? (
        <p className="px-4 pb-5 text-sm text-slate-600 sm:px-6">
          No scores yet. Ranks appear after the first predicted over ends.
        </p>
      ) : (
        <table aria-label={'Game ' + board.gameId + ' leaderboard'} className="standings">
          <thead>
            <tr>
              <th scope="col">Rank</th>
              <th scope="col">Fan</th>
              <th scope="col">Points</th>
            </tr>
          </thead>
          <tbody>
            {board.leaderboard.map((row) => (
              <tr
                key={row.userId}
                className={row.userId === userId ? 'bg-emerald-50 text-emerald-900' : ''}
              >
                <td>{row.rank}</td>
                <th scope="row">
                  <bdi>{row.name}</bdi>
                  {row.userId === userId && ' (you)'}
                </th>
                <td className="font-bold">{row.points}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  )
}

function Results({ picks, gameId }: { picks: Prediction[]; gameId: number }) {
  const scored = picks.find((p) => p.status === 'scored')
  const latest = picks.filter((p) => p.status !== 'pending').slice(0, 2)
  const voided = latest.find((p) => p.status === 'void')
  return (
    <div aria-live="polite" aria-atomic="true" className="text-sm">
      {picks
        .filter((p) => p.status === 'pending')
        .map((p) => (
          <p key={position(p)} className="pick-status">
            <strong>{position(p)}</strong> · {p.bucket} runs locked in
          </p>
        ))}
      {scored && (
        <p className="pick-status">
          <strong>
            {scored.gameId !== gameId && 'Game ' + scored.gameId + ' · '}
            {position(scored)}
          </strong>
          <span className="float-right font-bold text-emerald-900">+{scored.points} pts</span>
          <span className="mt-1 block">
            You picked {scored.bucket} · {scored.actualRuns}{' '}
            {scored.actualRuns === 1 ? 'run' : 'runs'} scored
          </span>
        </p>
      )}
      {voided && (
        <p className="pick-status">
          {voided.gameId !== gameId && 'Game ' + voided.gameId + ' · '}
          {position(voided)} never started. Pick void.
        </p>
      )}
    </div>
  )
}

export function Predict({
  match,
  active,
  connected,
  connection,
  event,
  session,
  openAccount,
  expire,
}: Props) {
  const { score } = match
  const { gameId, predictionWindow: target } = score
  const [board, setBoard] = useState<Leaderboard>()
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(true)
  const [revision, refresh] = useState(0)
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState('')
  const [choice, choose] = useState<{ window: string; bucket: Bucket }>()
  const sending = useRef<AbortController | null>(null)
  const windowKey = target ? target.innings + '-' + target.over : ''
  const picks = board?.predictions ?? []
  const accepted =
    target &&
    picks.find((p) => p.gameId === gameId && p.innings === target.innings && p.over === target.over)
  const selected = choice?.window === windowKey ? choice.bucket : undefined
  const token = session?.token
  const enabled = connected && !!board && !error && !loading && !pending
  // A zero-point result or a void may leave the public ranks unchanged.
  const ended = picks.find(
    (p) =>
      p.status === 'pending' &&
      (p.innings < score.innings || (p.innings === score.innings && p.over < score.currentOver)),
  )
  const needsResult = ended && position(ended)
  const largeBoard = event?.leaderboard === null ? event.through : 0
  useEffect(() => {
    if (needsResult) refresh((n) => n + 1)
  }, [needsResult])

  useEffect(() => {
    if (!connected) return
    const controller = new AbortController()
    async function load() {
      setLoading(true)
      setError(false)
      try {
        const response = await fetch(path + 'leaderboard', {
          headers: token ? { authorization: 'Bearer ' + token } : {},
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
          cache: 'no-store',
          redirect: 'error',
        })
        if (controller.signal.aborted) return
        if (response.status === 401) return expire()
        if (!response.ok) throw new Error()
        const next = leaderboardResponse.parse(await response.json())
        if (next.gameId !== gameId) throw new Error()
        if (!controller.signal.aborted) {
          setBoard((previous) =>
            token
              ? { ...next, predictions: mergePicks(previous?.predictions, next.predictions) }
              : next,
          )
        }
      } catch {
        if (!controller.signal.aborted) setError(true)
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    // Let Strict Mode clean up the first mount before starting a network read.
    queueMicrotask(() => {
      if (!controller.signal.aborted) void load()
    })
    return () => controller.abort()
  }, [connected, connection, gameId, token, revision, largeBoard, expire])

  useEffect(() => () => sending.current?.abort(), [])
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!target || !selected || !token || !enabled || accepted || sending.current) return
    const attempt = new AbortController()
    sending.current = attempt
    setPending(true)
    setNotice('')
    let confirmed = false
    try {
      const response = await fetch(path + 'predictions', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + token,
          'content-type': 'application/json',
          'x-game-id': String(gameId),
        },
        body: JSON.stringify({ innings: target.innings, over: target.over, bucket: selected }),
        signal: AbortSignal.any([attempt.signal, AbortSignal.timeout(6000)]),
        redirect: 'error',
      })
      if (attempt.signal.aborted) return
      if (response.status === 401) return expire()
      if (response.status === 409) {
        choose(undefined)
        setNotice('This over is locked or already picked. Check your latest picks.')
      } else {
        if (response.status !== 201) throw new Error()
        const saved = prediction.parse(await response.json())
        if (
          saved.gameId !== gameId ||
          saved.innings !== target.innings ||
          saved.over !== target.over ||
          saved.bucket !== selected
        )
          throw new Error()
        setBoard(
          (previous) =>
            previous && {
              ...previous,
              predictions: mergePicks(previous.predictions, [saved]),
            },
        )
        confirmed = true
      }
    } catch {
      setNotice('Could not confirm your pick. Check your picks before trying again.')
    } finally {
      sending.current = null
      if (!attempt.signal.aborted) {
        setPending(false)
        if (!confirmed) refresh((n) => n + 1)
      }
    }
  }

  const current =
    board && event?.gameId === gameId && event.leaderboard && event.through > board.through
      ? { ...board, through: event.through, leaderboard: event.leaderboard }
      : board
  return (
    <section hidden={!active} aria-label="Predictions" className="predict-panel self-start">
      <div className="border-b border-slate-200 p-4 sm:p-6">
        <p className="text-xs font-bold tracking-wider text-emerald-800 uppercase">
          Game {gameId} · Innings {score.innings} · {score.battingTeam}
        </p>
        <h2 className="mt-1 text-xl font-bold tracking-tight">
          {!connected
            ? 'Predictions paused'
            : target
              ? 'Runs in over ' + target.over + '?'
              : 'Predictions locked'}
        </h2>
        {!connected ? (
          <button className="primary mt-3" disabled>
            Confirm prediction
          </button>
        ) : !target ? (
          <p className="mt-2 text-sm">
            Over 20 is in progress. Picks reopen with the next innings.
          </p>
        ) : (
          <form onSubmit={submit} aria-busy={pending}>
            <p className="mt-1 text-sm text-slate-600">
              Extras count. The first delivery locks your pick, even a wide.
            </p>
            <fieldset
              className="my-4 grid grid-cols-3 gap-2"
              disabled={!session || !enabled || !!accepted}
            >
              <legend className="sr-only">Runs in over {target.over}</legend>
              {buckets.map((bucket) => (
                <label key={bucket} className="bucket">
                  <input
                    type="radio"
                    className="sr-only"
                    name="bucket"
                    value={bucket}
                    checked={(accepted?.bucket ?? selected) === bucket}
                    onChange={() => {
                      choose({ window: windowKey, bucket })
                      setNotice('')
                    }}
                  />
                  <span>
                    {bucket}
                    {(accepted?.bucket ?? selected) === bucket && <b aria-hidden="true"> ✓</b>}
                  </span>
                </label>
              ))}
            </fieldset>
            {!session ? (
              <button className="primary" type="button" onClick={openAccount}>
                Log in to predict
              </button>
            ) : (
              !accepted && (
                <button className="primary" type="submit" disabled={!selected || !enabled}>
                  {pending ? 'Submitting…' : 'Confirm prediction'}
                </button>
              )
            )}
          </form>
        )}
        <p className="mt-3 text-[0.8125rem] text-slate-600">
          Exact range <strong>10 pts</strong> · Adjacent <strong>3 pts</strong> · Otherwise{' '}
          <strong>0</strong>
        </p>
        {!connected ? (
          <p role="status" className="pick-status">
            Updates paused. Showing last known results.
          </p>
        ) : error ? (
          <p role="alert" className="pick-status">
            Couldn’t refresh picks and ranks.{' '}
            <button onClick={() => refresh((n) => n + 1)} className="min-h-11 font-bold underline">
              Retry
            </button>
          </p>
        ) : (
          loading &&
          !board && (
            <p role="status" className="mt-3 text-sm">
              Loading predictions…
            </p>
          )
        )}
        {notice && (
          <p role="alert" className="mt-3 text-sm text-amber-900">
            {notice}
          </p>
        )}
        <Results picks={picks} gameId={gameId} />
      </div>
      {current && <Standings board={current} userId={session?.user.id} />}
    </section>
  )
}
