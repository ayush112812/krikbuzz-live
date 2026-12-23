import { setTimeout as delay } from 'node:timers/promises'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { FastifyBaseLogger } from 'fastify'
import { WebSocket } from 'ws'
import { readBallBatch } from './replay.js'

export function subscription(
  socket: WebSocket,
  db: NodePgDatabase,
  matchId: string,
  since: number,
  log: FastifyBaseLogger,
  maxBytes = 512 * 1024,
) {
  let lastSent = since
  let target = since
  let buffering = true
  const open = () => socket.readyState === WebSocket.OPEN

  function send(payload: string) {
    if (!open()) return false
    if (socket.bufferedAmount + Buffer.byteLength(payload) > maxBytes) {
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
    while (open() && lastSent < target) {
      const batch = await readBallBatch(db, matchId, lastSent, Math.min(target, lastSent + 64))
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
      }
    }
    // No await between observing an empty range and switching to live sends.
    buffering = false
    send(JSON.stringify({ type: 'ready', matchId, through: lastSent }))
  }

  function offer(seq: number, payload: string) {
    if (seq <= lastSent || !open()) return
    target = Math.max(target, seq)
    if (buffering) return
    if (seq !== lastSent + 1) {
      void replay(target).catch(failed)
    } else if (send(payload)) lastSent = seq
  }
  return { offer, replay, failed }
}

export type Subscription = ReturnType<typeof subscription>
