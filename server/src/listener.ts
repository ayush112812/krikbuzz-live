import { setTimeout as delay } from 'node:timers/promises'
import type { FastifyBaseLogger } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import { z } from 'zod'

const hint = z.object({ schema: z.string(), matchId: z.string(), seq: z.int().positive() })

// LISTEN is session-scoped. Never return this session to the ordinary query pool.
// Reconcile on every successful subscription, including the first one.
export async function listenForBalls(
  pool: Pool,
  signal: AbortSignal,
  log: Pick<FastifyBaseLogger, 'info' | 'warn'>,
  connected: (client: PoolClient) => void,
  notify: (matchId: string, seq: number) => void,
) {
  let retry = 500
  while (!signal.aborted) {
    let client: PoolClient | undefined
    let wake: () => void
    const ended = new Promise<void>((resolve) => {
      wake = resolve
    })
    const disconnect = () => wake()
    signal.addEventListener('abort', disconnect, { once: true })
    try {
      client = await pool.connect()
      client.on('error', disconnect)
      client.once('end', disconnect)
      if (signal.aborted) break
      const { rows } = await client.query<{ schema: string }>('select current_schema() as schema')
      client.on('notification', (message) => {
        if (signal.aborted || message.channel !== 'krikbuzz_balls' || !message.payload) return
        try {
          const event = hint.parse(JSON.parse(message.payload))
          if (event.schema === rows[0]?.schema) notify(event.matchId, event.seq)
        } catch {
          log.warn('Invalid delivery notification')
        }
      })
      await client.query('LISTEN krikbuzz_balls')
      if (signal.aborted) break
      retry = 500
      log.info('Delivery listener connected')
      connected(client)
      await ended
    } catch {
      // Failed setup and broken sessions share the same retry path.
    } finally {
      signal.removeEventListener('abort', disconnect)
      client?.release(true)
    }
    if (!signal.aborted) {
      log.warn({ retryMs: retry }, 'Delivery listener unavailable, polling continues')
      await delay(retry, undefined, { signal }).catch(() => {})
      retry = Math.min(retry * 2, 5000)
    }
  }
}
