import { useEffect, useState } from 'react'
import { createStore, useStore } from 'zustand'
import {
  liveScoreFromSnapshot,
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
  recent: PublicBall[]
  previous: MatchSnapshot['previousResult']
  finalBall: PublicBall | null
  lastBallAt: string | null
}

type Phase =
  | 'Loading'
  | 'Connecting'
  | 'Live'
  | 'Reconnecting'
  | 'Offline'
  | 'Delayed'
  | 'Unavailable'
type State = { phase: Phase; match: Match | null; retry: () => void; announcement: string }

function snapshot(value: unknown): Match {
  const { matches } = matchesResponse.parse(value)
  const demo = matches.find((m) => m.id === 'demo')
  if (!demo) throw new Error('Demo unavailable')
  return {
    title: demo.title,
    seq: demo.latestSeq,
    score: liveScoreFromSnapshot(demo),
    recent: demo.recentBalls,
    previous: demo.previousResult,
    finalBall: null,
    lastBallAt: demo.lastBallAt,
  }
}

function apply(match: Match, ball: PublicBall): Match {
  if (ball.matchId !== 'demo') throw new Error('Unexpected match')
  if (ball.seq <= match.seq) return match
  const { after } = ball
  if (
    ball.seq !== match.seq + 1 ||
    ball.gameId !== match.score.gameId ||
    ball.innings !== match.score.innings ||
    !after ||
    after.gameId !== (ball.gameEnded ? ball.gameId + 1 : ball.gameId) ||
    after.innings !== (ball.gameEnded ? 1 : ball.inningsEnded ? 2 : ball.innings)
  )
    throw new Error('Delivery needs replay')

  // The result belongs to the old game. The next score and its empty feed start together.
  return {
    ...match,
    score: after,
    seq: ball.seq,
    recent: ball.gameEnded ? [] : [...match.recent.slice(-23), ball],
    previous: ball.result ? { gameId: ball.gameId, result: ball.result } : match.previous,
    finalBall: ball.gameEnded ? ball : match.finalBall,
    lastBallAt: ball.createdAt,
  }
}

function matchStore() {
  return createStore<State>(() => ({
    phase: 'Loading',
    match: null,
    retry: () => {},
    announcement: '',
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
  let needSnapshot = !store.getState().match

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
    const phase = store.getState().match ? (stale() ? 'Delayed' : 'Reconnecting') : 'Unavailable'
    store.setState({ phase: navigator.onLine ? phase : 'Offline', announcement: '' })
    const backoff = Math.min(10_000, 500 * 2 ** Math.min(5, failures++))
    timer = window.setTimeout(
      connect,
      navigator.onLine ? backoff * (0.6 + 0.4 * Math.random()) : 10_000,
    )
  }

  // Three missed beats plus slack. A successful handshake alone cannot clear a stall.
  function stale() {
    return performance.now() - lastUpdate >= staleMs
  }

  // A replay received just now may still describe a stalled simulator.
  function noteTime(at: string | null) {
    lastUpdate = at ? Math.min(performance.now(), Date.parse(at) - serverTimeOrigin) : -Infinity
  }

  function watch() {
    window.clearTimeout(timer)
    timer = window.setTimeout(retry, staleMs)
  }

  async function connect() {
    cancel()
    const id = generation
    try {
      if (needSnapshot) {
        request = new AbortController()
        const response = await fetch('/api/matches', {
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
          cache: 'no-store',
        })
        if (!response.ok) throw new Error('Snapshot unavailable')
        const match = snapshot(await response.json())
        if (id !== generation) return
        // Compare the server's timestamps, then track elapsed time on the device.
        const now = Date.parse(response.headers.get('date') ?? '') || Date.now()
        serverTimeOrigin = now - performance.now()
        noteTime(match.lastBallAt)
        needSnapshot = false
        store.setState({ match, phase: 'Connecting' })
      }

      const url = new URL('/ws', location.href)
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      url.searchParams.set('matchId', 'demo')
      url.searchParams.set('since', String(store.getState().match!.seq))
      socket = new WebSocket(url)
      watch()
      let ready = false
      socket.onmessage = (event) => {
        if (id !== generation) return
        try {
          const message = JSON.parse(event.data)
          const match = store.getState().match!
          if (message.type === 'ready') {
            const marker = socketReady.parse(message)
            if (marker.matchId !== 'demo' || marker.through !== match.seq) return retry()
            ready = true
            store.setState({ phase: stale() ? 'Delayed' : 'Live' })
          }
          if (message.type !== 'ball') return
          const ball = publicBall.parse(message)
          const next = apply(match, ball)
          if (match === next) return
          watch()
          noteTime(ball.createdAt)
          failures = 0
          // Replacement is atomic. A disconnect always resumes from the rendered model.
          store.setState({
            match: next,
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
        if (code === 4409) needSnapshot = true
        retry()
      }
    } catch {
      if (id === generation) retry()
    }
  }

  function online() {
    if (!socket) void connect()
  }

  store.setState({ retry: connect })
  window.addEventListener('offline', retry)
  window.addEventListener('online', online)
  // Strict Mode mounts, cleans up and mounts again before this microtask runs.
  queueMicrotask(() => {
    if (generation === 0) void connect()
  })
  return () => {
    window.removeEventListener('offline', retry)
    window.removeEventListener('online', online)
    cancel()
  }
}

export function useLiveMatch() {
  const [store] = useState(matchStore)
  useEffect(() => follow(store), [store])
  return useStore(store)
}
