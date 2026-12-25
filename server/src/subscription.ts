import { setTimeout as delay } from 'node:timers/promises'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { FastifyBaseLogger } from 'fastify'
import { WebSocket } from 'ws'
import type { RecentBalls } from './cache.js'
import { readBallBatch } from './replay.js'

export function subscription(
  socket: WebSocket,
  db: NodePgDatabase,
  matchId: string,
  since: number,
  log: FastifyBaseLogger,
  maxBytes = 512 * 1024,
  cache?: RecentBalls,
  slow?: () => void,
) {
  let lastSent = since
  let target = since
  let buffering = true
  let refreshChat = 0
  let refreshBoard: string | undefined
  const lines = new Map<number, string>()
  const summaries = new Map<number, string>()
  function summary(seq: number, frame: string) {
    if (!open()) return
    if (summaries.size >= 8) summaries.delete(summaries.keys().next().value!)
    summaries.set(seq, frame)
    flush()
  }
  const open = () => socket.readyState === WebSocket.OPEN

  function send(payload: string) {
    if (!open()) return false
    if (socket.bufferedAmount + Buffer.byteLength(payload) > maxBytes) {
      slow?.()
      log.warn({ lastSent, queued: socket.bufferedAmount }, 'Slow WebSocket reader')
      socket.close(1013, 'Resume from last applied delivery')
      return false
    }
    try {
      socket.send(payload, (error) => {
        if (error) socket.terminate()
      })
      return true
    } catch {
      socket.terminate()
      return false
    }
  }

  function failed() {
    if (!open()) return
    log.warn({ lastSent, target }, 'WebSocket replay interrupted')
    socket.close(1013, 'Retry from last applied delivery')
  }

  async function replay(through: number) {
    target = Math.max(target, through)
    buffering = true
    // The buffer is a range in durable history. Re-read it in small pages even
    // when notifications during replay are duplicated, sparse or out of order.
    // Check the entire pinned suffix once. A miss switches this replay to PostgreSQL.
    let cached = lastSent < target ? await cache?.read(db, matchId, lastSent, target) : undefined
    while (open() && lastSent < target) {
      const batch =
        cached ?? (await readBallBatch(db, matchId, lastSent, Math.min(target, lastSent + 64)))
      cached = undefined
      for (const ball of batch) {
        if (!open()) return
        const payload = JSON.stringify(ball)
        const bytes = Buffer.byteLength(payload)
        if (socket.bufferedAmount + bytes > maxBytes) {
          const until = performance.now() + 2000
          while (open() && socket.bufferedAmount + bytes > maxBytes && performance.now() < until)
            await delay(10)
        }
        if (!send(payload)) return
        lastSent = ball.seq
        if (ball.commentaryStatus === 'ready' || ball.commentaryStatus === 'failed')
          lines.delete(ball.seq)
      }
    }
    // No await between observing an empty range and switching to live sends.
    buffering = false
    send(JSON.stringify({ type: 'ready', matchId, through: lastSent }))
    flush()
  }

  function offer(seq: number, payload: string) {
    if (seq <= lastSent || !open()) return
    target = Math.max(target, seq)
    if (buffering) return
    if (seq !== lastSent + 1) {
      void replay(target).catch(failed)
    } else if (send(payload)) lastSent = seq
  }
  function leaderboard(through: number, payload: string, refresh: string) {
    // Rejoining clients read a fresh board after ready. Keep room for deliveries.
    if (buffering || through > lastSent || !open()) return
    const frame = Buffer.byteLength(payload) <= maxBytes / 2 ? payload : refresh
    if (socket.bufferedAmount + Buffer.byteLength(frame) > maxBytes / 2) {
      refreshBoard = refresh
    } else {
      refreshBoard = undefined
      send(frame)
    }
  }
  // Leave at least half the socket budget for balls. Under congestion,
  // remember only the latest refresh markers and let HTTP fill in the gap.
  function chat(position: number, frame: string) {
    if (buffering || !open()) return
    if (refreshChat || socket.bufferedAmount + Buffer.byteLength(frame) > maxBytes / 4)
      refreshChat = position
    else send(frame)
  }
  function commentary(seq: number, frame: string) {
    if (!open()) return
    if (
      !buffering &&
      seq <= lastSent &&
      socket.bufferedAmount + Buffer.byteLength(frame) <= maxBytes / 4
    )
      send(frame)
    else {
      // A bounded queue protects replay and slow readers. The browser also
      // reconciles visible pending lines over HTTP.
      if (lines.size >= 64) lines.delete(lines.keys().next().value!)
      lines.set(seq, frame)
    }
  }
  function flush() {
    if (buffering || !open() || socket.bufferedAmount > maxBytes / 4) return
    if (refreshBoard) {
      send(refreshBoard)
      refreshBoard = undefined
    }
    if (refreshChat) {
      send(JSON.stringify({ type: 'chat_sync', matchId, through: refreshChat }))
      refreshChat = 0
    }
    for (const [seq, frame] of summaries) {
      if (seq <= lastSent && socket.bufferedAmount + Buffer.byteLength(frame) <= maxBytes / 4) {
        summaries.delete(seq)
        send(frame)
      }
    }
    for (const [seq, frame] of lines) {
      if (seq > lastSent || socket.bufferedAmount + Buffer.byteLength(frame) > maxBytes / 4)
        continue
      lines.delete(seq)
      send(frame)
    }
  }
  return { offer, replay, failed, leaderboard, chat, commentary, summary, flush }
}

export type Subscription = ReturnType<typeof subscription>
