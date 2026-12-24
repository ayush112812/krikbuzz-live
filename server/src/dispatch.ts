import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { FastifyBaseLogger } from 'fastify'
import { databaseTimeout } from './transaction.js'
import { highWater, readBallBatch } from './replay.js'
import type { RealtimeOptions } from './realtime.js'
import type { Subscription } from './subscription.js'

export function dispatcher(
  db: NodePgDatabase,
  matchId: string,
  log: FastifyBaseLogger,
  { pollMs = 250, hooks }: RealtimeOptions,
) {
  const fans = new Set<Subscription>()
  let cursor: number | undefined
  let target = 0
  let pending = false
  let hinted = false
  let recovered = 0
  let readFailures = 0
  let timeouts = 0
  let running = false
  let failures = 0
  let lastLog = 0
  let timer: NodeJS.Timeout | undefined

  function status() {
    return {
      recovered,
      readFailures,
      timeouts,
      latest: target,
      dispatched: cursor,
      lag: target - (cursor ?? target),
      fans: fans.size,
    }
  }

  async function drain() {
    running = true
    try {
      while (fans.size && pending && cursor !== undefined) {
        pending = false
        const reconciling = !hinted
        hinted = false
        const latest = await highWater(db, matchId)
        if (latest === undefined) throw new Error('Match unavailable')
        target = Math.max(latest, target)
        while (fans.size && cursor < target) {
          await hooks?.dispatch?.(cursor, target)
          const batch = await readBallBatch(db, matchId, cursor, Math.min(target, cursor + 64))
          // readBallBatch verifies the entire page before cursor advancement.
          for (const ball of batch) {
            const payload = JSON.stringify(ball)
            for (const fan of fans) fan.offer(ball.seq, payload)
            if (reconciling) recovered++
            cursor = ball.seq
            hooks?.dispatched?.(cursor)
          }
        }
        if (failures || performance.now() - lastLog > 30000) {
          log.info(status(), 'Delivery dispatcher progress')
          lastLog = performance.now()
        }
        failures = 0
      }
    } catch (error) {
      if (databaseTimeout(error)) timeouts++
      readFailures++
      if (++failures === 1 || failures % 20 === 0)
        log.warn({ ...status(), failures }, 'Delivery reconciliation failed, retrying on next poll')
    } finally {
      running = false
    }
  }

  // Coalesce hints that arrive during I/O. Only a fresh database read can
  // raise the committed target. The next tick also retries any failed read.
  function wake(seq?: number) {
    if (cursor === undefined || (seq !== undefined && seq <= cursor)) return
    if (seq !== undefined) hinted = true
    pending = true
    if (!running) void drain()
  }

  function captured(through: number) {
    if (cursor === undefined) {
      // The first captured snapshot covers all earlier history. Other initial
      // reads may complete in reverse order, so each replay also covers cursor.
      cursor = through
      target = through
      timer = setInterval(wake, pollMs)
    } else if (through > cursor) wake()
    return Math.max(through, cursor)
  }

  return { fans, wake, captured, status, stop: () => clearInterval(timer) }
}
