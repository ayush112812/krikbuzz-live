import { setImmediate } from 'node:timers/promises'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { readChat } from './chat.js'
import type { Subscription } from './subscription.js'

// One independent ordered drain per active room. Neither Pub/Sub nor the
// client-provided delivery cursor is authoritative for chat.
export function chatRoom(
  db: NodePgDatabase,
  matchId: string,
  fans: Set<Subscription>,
  pollMs = 1500,
) {
  let position: number | undefined
  let pending = false
  let running = false
  let stopped = false
  let timer: NodeJS.Timeout | undefined
  let failures = 0
  async function drain() {
    running = true
    try {
      while (!stopped && pending && position !== undefined) {
        pending = false
        const page = await readChat(db, matchId, position)
        if (stopped) return
        for (const message of page.messages) {
          if (message.position !== position + 1) throw new Error('Incomplete chat history')
          const frame = JSON.stringify({ type: 'chat', ...message })
          for (const fan of fans) fan.chat(message.position, frame)
          position = message.position
        }
        if (page.hasMore) {
          pending = true
          await setImmediate()
        }
      }
    } catch {
      failures++
    } finally {
      running = false
    }
  }
  function wake() {
    if (stopped || position === undefined) return
    pending = true
    if (!running) void drain()
  }
  function start(through: number) {
    if (stopped || position !== undefined) return
    position = through
    timer = setInterval(() => {
      for (const fan of fans) fan.flush()
      wake()
    }, pollMs)
  }
  return {
    start,
    wake,
    status: () => ({ position, failures }),
    stop() {
      stopped = true
      clearInterval(timer)
    },
  }
}
