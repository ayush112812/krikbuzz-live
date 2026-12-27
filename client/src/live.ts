import { advanceCards, type Cards } from './cards.js'
import { openScorecards, prepareShell } from './offline.js'
import { useEffect, useState } from 'react'
import { createStore, useStore } from 'zustand'
import { commentaryStore, type CommentaryStore } from './commentary.js'
import {
  chatEvent,
  inningsSummary,
  type InningsSummary,
  chatSync,
  type ChatMessage,
  liveScoreFromSnapshot,
  leaderboardEvent,
  type LeaderboardEvent,
  matchesResponse,
  publicBall,
  socketReady,
  type LiveScore,
  type MatchSnapshot,
  type PublicBall,
} from '@krikbuzz/shared'

export type Match = {
  title: string
  seq: number
  score: LiveScore
  cards: Cards
  recent: PublicBall[]
  previous: MatchSnapshot['previousResult']
  finalBall: PublicBall | null
  lastBallAt: string | null
}

type Phase =
  | 'Loading'
  | 'Connecting'
  | 'Waiting'
  | 'Recovering'
  | 'Live'
  | 'Reconnecting'
  | 'Offline'
  | 'Delayed'
  | 'Unavailable'
type State = {
  saved: { seq: number; at: string } | null
  shellReady: boolean
  restored: boolean
  commentary: CommentaryStore
  recap: InningsSummary | null
  phase: Phase
  match: Match | null
  retry: () => void
  announcement: string
  chat: ChatMessage[]
  chatThrough: number
  board: LeaderboardEvent | null
  connection: number
}

function snapshot(value: unknown): Match {
  const { matches } = matchesResponse.parse(value)
  const demo = matches.find((m) => m.id === 'demo')
  if (!demo) throw new Error('Demo unavailable')
  return {
    title: demo.title,
    seq: demo.latestSeq,
    score: liveScoreFromSnapshot(demo),
    cards: demo.scorecard.innings,
    recent: demo.recentBalls,
    previous: demo.previousResult,
    finalBall: null,
    lastBallAt: demo.lastBallAt,
  }
}

// Legacy deliveries can advance verified facts before the player figures
// are known. Only commit a complete Match to the visible store.
type Timeline = Omit<Match, 'score'> & { score: LiveScore | Pick<LiveScore, 'gameId' | 'innings'> }

function hasFigures(score: Timeline['score']): score is LiveScore {
  return 'batters' in score
}

function advance(match: Timeline, ball: PublicBall): Timeline {
  if (ball.matchId !== 'demo') throw new Error('Unexpected match')
  if (ball.seq <= match.seq) return match
  const { after } = ball
  const gameId = ball.gameEnded ? ball.gameId + 1 : ball.gameId
  const innings = ball.gameEnded ? 1 : ball.inningsEnded ? 2 : ball.innings
  if (
    ball.seq !== match.seq + 1 ||
    ball.gameId !== match.score.gameId ||
    ball.innings !== match.score.innings ||
    (after && (after.gameId !== gameId || after.innings !== innings))
  )
    throw new Error('Delivery needs replay')

  // The result belongs to the old game. The next score and its empty feed start together.
  return {
    ...match,
    score: after ?? { gameId, innings },
    cards: advanceCards(match.cards, ball),
    seq: ball.seq,
    recent: ball.gameEnded ? [] : [...match.recent.slice(-23), ball],
    previous: ball.result ? { gameId: ball.gameId, result: ball.result } : match.previous,
    finalBall: ball.gameEnded ? ball : match.finalBall,
    lastBallAt: ball.createdAt,
  }
}

function matchStore() {
  return createStore<State>(() => ({
    saved: null,
    shellReady: false,
    restored: false,
    commentary: commentaryStore(),
    recap: null,
    phase: 'Loading',
    match: null,
    retry: () => {},
    announcement: '',
    chat: [],
    chatThrough: 0,
    board: null,
    connection: 0,
  }))
}

function announce(ball: PublicBall, team: string) {
  if (ball.result) return ball.result
  if (!ball.isWicket && !ball.overEnded && !ball.inningsEnded) return ''
  const { runs, wickets, overs } = ball.score
  return `${ball.isWicket ? 'Wicket. ' : ''}${team} ${runs} for ${wickets} after ${overs} overs.`
}

function follow(store: ReturnType<typeof matchStore>) {
  let generation = 0
  let socket: WebSocket | undefined
  let request: AbortController | undefined
  let timer: number | undefined
  let failures = 0
  const staleMs = 10_000
  let serverTimeOrigin = Date.now() - performance.now()
  let lastUpdate = -Infinity
  let waitingSince: number | undefined
  let needSnapshot = !store.getState().match
  let storage: Awaited<ReturnType<typeof openScorecards>> | undefined
  let reset = false
  let syncClock = false
  let saving = false
  let disposed = false
  let queued: Match | undefined
  // Coalesce bursts of replay. Only a committed model is eligible, never the
  // pending legacy timeline, the paused feed or the HTTP look-ahead.
  async function flush() {
    if (saving || !storage) return
    saving = true
    while (queued && !disposed) {
      const match = queued
      queued = undefined
      const replacing = reset
      try {
        const savedAt = await storage.save(match, replacing)
        if (replacing && savedAt) reset = false
        if (store.getState().match === match)
          store.setState({ saved: savedAt ? { seq: match.seq, at: savedAt } : null })
      } catch {
        store.setState({ saved: null })
      }
    }
    saving = false
  }
  const unsubscribe = store.subscribe(({ match }, before) => {
    if (!storage || !match || match === before.match || match === storage.saved) return
    if (!saving && !queued) window.setTimeout(flush, 0)
    queued = match
  })

  function cancel() {
    generation++
    window.clearTimeout(timer)
    request?.abort()
    request = undefined
    socket?.close()
    socket = undefined
  }

  function retry() {
    cancel()
    const phase = syncClock
      ? 'Offline'
      : store.getState().match
        ? stale()
          ? 'Delayed'
          : 'Reconnecting'
        : 'Unavailable'
    store.setState({ phase: navigator.onLine ? phase : 'Offline', announcement: '' })
    const backoff = Math.min(10_000, 500 * 2 ** Math.min(5, failures++))
    timer = window.setTimeout(
      connect,
      navigator.onLine ? backoff * (0.6 + 0.4 * Math.random()) : 10_000,
    )
  }

  // Three missed beats plus slack. A successful handshake alone cannot clear a stall.
  function stale() {
    return performance.now() - (waitingSince ?? lastUpdate) >= staleMs
  }

  // A replay received just now may still describe a stalled simulator.
  function noteTime(at: string | null) {
    waitingSince = undefined
    lastUpdate = at ? Math.min(performance.now(), Date.parse(at) - serverTimeOrigin) : -Infinity
  }

  function watch() {
    window.clearTimeout(timer)
    timer = window.setTimeout(retry, staleMs)
  }

  async function readSnapshot(id: number) {
    request = new AbortController()
    const response = await fetch('/api/matches', {
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
      cache: 'no-store',
    })
    if (!response.ok) throw new Error('Snapshot unavailable')
    const match = snapshot(await response.json())
    if (id !== generation) return
    const now = Date.parse(response.headers.get('date') ?? '') || Date.now()
    serverTimeOrigin = now - performance.now()
    return match
  }

  async function connect() {
    cancel()
    const id = generation
    try {
      if (needSnapshot) {
        const match = await readSnapshot(id)
        if (!match || id !== generation) return
        noteTime(match.lastBallAt)
        needSnapshot = false
        store.setState({
          match,
          phase: 'Connecting',
          saved: null,
          ...(reset && { commentary: commentaryStore(), recap: null, board: null }),
        })
      } else if (syncClock) {
        // A successful probe calibrates staleness, even with a skewed device
        // clock. Never substitute its newer score for the saved replay cursor.
        if (!(await readSnapshot(id)) || id !== generation) return
        syncClock = false
        noteTime(store.getState().match!.lastBallAt)
        store.setState({ phase: 'Recovering' })
      }

      const url = new URL('/ws', location.href)
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      url.searchParams.set('matchId', 'demo')
      url.searchParams.set('since', String(store.getState().match!.seq))
      socket = new WebSocket(url)
      watch()
      let ready = false
      let pending: Timeline | undefined
      let boundary: Match | undefined
      let refreshing = false

      // Use a single snapshot after replay. If HTTP gets ahead, keep checking
      // consecutive socket frames through that boundary before exposing it.
      async function recover() {
        if (!ready || !pending || refreshing) return
        refreshing = true
        try {
          if (!boundary) {
            const minimum = pending.seq
            boundary = await readSnapshot(id)
            if (!boundary || id !== generation) return
            if (boundary.seq < minimum) throw new Error('Stale scorecard')
          }
          if (pending.seq < boundary.seq) return
          const score = pending.seq === boundary.seq ? boundary.score : pending.score
          if (!hasFigures(score)) {
            // A further legacy frame arrived while the snapshot was in flight.
            boundary = undefined
            return
          }
          if (score.gameId !== pending.score.gameId || score.innings !== pending.score.innings)
            throw new Error('Inconsistent scorecard')
          const match = {
            ...pending,
            score,
            cards: pending.seq === boundary.seq ? boundary.cards : pending.cards,
          }
          pending = boundary = undefined
          noteTime(match.lastBallAt)
          failures = 0
          store.setState({
            match,
            phase: stale() ? 'Delayed' : 'Live',
            announcement: '',
          })
        } catch {
          if (id === generation) retry()
        } finally {
          refreshing = false
          if (id === generation && pending && !boundary) void recover()
        }
      }
      socket.onmessage = (event) => {
        if (id !== generation) return
        try {
          const message = JSON.parse(event.data)
          const match = store.getState().match!
          const timeline = pending ?? match
          if (message.type === 'innings_summary') {
            const parsed = inningsSummary.safeParse(message)
            if (
              ready &&
              parsed.success &&
              parsed.data.matchId === 'demo' &&
              parsed.data.finalSeq <= timeline.seq
            )
              store.setState({ recap: parsed.data })
            return
          }
          if (message.type === 'commentary') {
            store.getState().commentary.receive(message)
            return
          }
          if (message.type === 'chat') {
            const item = chatEvent.safeParse(message)
            if (ready && item.success && item.data.matchId === 'demo') {
              const current = store.getState().chat
              if (item.data.position > (current.at(-1)?.position ?? 0))
                store.setState({ chat: [...current.slice(-79), item.data] })
            }
            return
          }
          if (message.type === 'chat_sync') {
            const marker = chatSync.safeParse(message)
            if (ready && marker.success && marker.data.matchId === 'demo')
              store.setState((s) => ({ chatThrough: Math.max(s.chatThrough, marker.data.through) }))
            return
          }
          if (message.type === 'leaderboard') {
            const parsed = leaderboardEvent.safeParse(message)
            if (
              ready &&
              !pending &&
              parsed.success &&
              parsed.data.matchId === 'demo' &&
              parsed.data.gameId === match.score.gameId &&
              parsed.data.through <= match.seq &&
              parsed.data.through > (store.getState().board?.through ?? -1)
            )
              store.setState({ board: parsed.data })
            return
          }
          if (message.type === 'ready') {
            const marker = socketReady.parse(message)
            if (marker.matchId !== 'demo' || marker.through !== timeline.seq) return retry()
            ready = true
            store.setState((s) => ({ connection: s.connection + 1, board: null }))
            if (pending) return void recover()
            if (match.seq === 0) waitingSince ??= performance.now()
            store.setState({ phase: stale() ? 'Delayed' : match.seq === 0 ? 'Waiting' : 'Live' })
          }
          if (message.type !== 'ball') return
          const ball = publicBall.parse(message)
          const next = advance(timeline, ball)
          if (timeline === next) return
          watch()
          if (pending || !ball.after) {
            if (!pending) store.setState({ phase: 'Recovering', announcement: '' })
            pending = next
            return void recover()
          }
          noteTime(ball.createdAt)
          failures = 0
          // Replacement is atomic. A disconnect always resumes from the rendered model.
          store.setState({
            match: { ...next, score: ball.after },
            ...(ready && {
              phase: stale() ? 'Delayed' : 'Live',
              announcement: announce(ball, match.score.battingTeam),
            }),
          })
        } catch {
          retry()
        }
      }
      socket.onclose = ({ code }) => {
        if (id !== generation) return
        // Only a confirmed future cursor can invalidate the local delivery history.
        if (code === 4409) {
          needSnapshot = true
          reset = true
          queued = undefined
        }
        retry()
      }
    } catch {
      if (id === generation) retry()
    }
  }

  function online() {
    if (!socket) void connect()
  }

  async function start() {
    if (import.meta.env.PROD) {
      void prepareShell()
        .then((shellReady) => store.setState({ shellReady }))
        .catch(() => {})
      const opening = openScorecards().catch(() => undefined)
      // A blocked database must not stall the online match or overwrite it later.
      storage = await Promise.race([
        opening,
        new Promise<undefined>((resolve) => window.setTimeout(resolve, 1500)),
      ])
      if (!storage || disposed) void opening.then((db) => db?.close())
      if (disposed) return
      const match = storage?.saved
      if (match) {
        needSnapshot = false
        syncClock = true
        store.setState({
          match,
          saved: { seq: match.seq, at: match.savedAt },
          restored: true,
          phase: navigator.onLine ? 'Connecting' : 'Offline',
        })
      }
    }
    store.setState({ retry: connect })
    window.addEventListener('offline', retry)
    window.addEventListener('online', online)
    void connect()
  }
  // Strict Mode mounts, cleans up and mounts again before this microtask runs.
  queueMicrotask(() => {
    if (generation === 0) void start()
  })
  return () => {
    disposed = true
    unsubscribe()
    storage?.close()
    window.removeEventListener('offline', retry)
    window.removeEventListener('online', online)
    cancel()
  }
}

export function useLiveMatch() {
  const [store] = useState(matchStore)
  useEffect(() => follow(store), [store])
  const state = useStore(store)
  const { commentary, connection } = state
  useEffect(() => {
    if (!connection) return
    const controller = new AbortController()
    const refresh = () => void commentary.reconcile(controller.signal)
    refresh()
    const interval = window.setInterval(refresh, 30000)
    return () => {
      controller.abort()
      window.clearInterval(interval)
    }
  }, [commentary, connection])
  return state
}
