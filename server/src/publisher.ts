import { randomUUID } from 'node:crypto'
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { Pool } from 'pg'
import { cacheKeys, digest, recentBalls } from './cache.js'
import { listenForBalls } from './listener.js'
import { redisLink } from './redis.js'
import { serializeDelivery } from './replay.js'
import { databaseTimeout } from './transaction.js'
import { balls } from './schema.js'
import { markProgress } from './progress.js'

export type Publication = {
  id: string
  cutover: number
  latest: number
  published: number | null
  backlog: number
  ageMs: number | null
}

// The partial index can seek past even years of deliberately unpublished history.
// Publication always advances a prefix, so the first pending row also measures lag.
export async function publicationStatus(pool: Pool) {
  const result = await pool.query<Publication>(`
    SELECT id, publish_after AS cutover, latest_seq AS latest,
      nullif(coalesce(pending.seq - 1, latest_seq), publish_after) AS published,
      coalesce(latest_seq - pending.seq + 1, 0) AS backlog,
      round(1000 * extract(epoch FROM clock_timestamp() - last_ball_at))::float8 AS "ageMs"
    FROM matches LEFT JOIN LATERAL (
      SELECT seq FROM balls WHERE match_id = matches.id
        AND seq > matches.publish_after AND published_at IS NULL ORDER BY seq LIMIT 1
    ) pending ON true`)
  return result.rows
}

type Hooks = {
  beforePublish?: (seq: number) => Promise<void>
  afterPublish?: (seq: number) => Promise<void>
}
const release = `
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`

// The caller owns the pool. Its only long-lived session is LISTEN, never a transaction.
export function startPublisher(pool: Pool, url: string, namespace: string, hooks: Hooks = {}) {
  const db = drizzle(pool)
  const link = redisLink(url)
  const cache = recentBalls(link, namespace)
  const controller = new AbortController()
  const active = new Map<string, Promise<void>>()
  const boundaries = new Map<string, number>()
  let sweeping: Promise<void> | undefined
  let failures = 0
  let timeouts = 0
  let lastWarning = -Infinity
  let lastReport = -Infinity
  function failed(error: unknown) {
    if (databaseTimeout(error)) timeouts++
    failures++
    if (performance.now() - lastWarning > 10000) {
      console.warn('Publication failed, retrying from PostgreSQL')
      lastWarning = performance.now()
    }
  }

  async function drain(id: string, cutover: number) {
    const lease = cacheKeys(namespace, id).lease
    const token = randomUUID()
    // Acquire before reading. The script checks the same token atomically with
    // PUBLISH, so an expired or disconnected worker cannot send stale work.
    if (!(await link.run((c) => c.set(lease, token, { NX: true, PX: 2000 })))) return
    try {
      for (let n = 0; n < 64 && !controller.signal.aborted; n++) {
        const [row] = await db
          .select()
          .from(balls)
          .where(and(eq(balls.matchId, id), gt(balls.seq, cutover), isNull(balls.publishedAt)))
          .orderBy(asc(balls.seq))
          .limit(1)
        if (!row) return
        const ball = serializeDelivery(row)
        await hooks.beforePublish?.(row.seq)
        await cache.write(ball, token)
        await hooks.afterPublish?.(row.seq)
        await db
          .update(balls)
          .set({ publishedAt: sql`clock_timestamp()`, publicationDigest: digest(ball) })
          .where(and(eq(balls.matchId, id), eq(balls.seq, row.seq), isNull(balls.publishedAt)))
      }
    } finally {
      await link.run((c) => c.eval(release, { keys: [lease], arguments: [token] }))
    }
  }

  function wake(id: string) {
    const cutover = boundaries.get(id)
    if (
      cutover === undefined ||
      active.has(id) ||
      controller.signal.aborted ||
      !link.status().ready
    )
      return
    const task = drain(id, cutover)
      .catch(failed)
      .finally(() => active.delete(id))
    active.set(id, task)
  }
  function sweep() {
    if (sweeping || controller.signal.aborted) return
    sweeping = publicationStatus(pool)
      .then((rows) => {
        if (link.status().ready && rows.some((r) => r.id === 'demo' && !r.backlog)) markProgress()
        for (const row of rows) {
          boundaries.set(row.id, row.cutover)
          if (row.backlog) wake(row.id)
        }
        if (performance.now() - lastReport > 30000) {
          lastReport = performance.now()
          console.info(JSON.stringify({ publisher: link.status(), failures, matches: rows }))
        }
      })
      .catch(failed)
      .finally(() => {
        sweeping = undefined
      })
  }

  const listening = listenForBalls(pool, controller.signal, console, sweep, wake)
  void link.start()?.then(sweep)
  const timer = setInterval(sweep, 250)
  return {
    status: () => ({ ...link.status(), failures, timeouts, active: active.size }),
    async close() {
      controller.abort()
      clearInterval(timer)
      await Promise.all([listening, sweeping, ...active.values()])
      await link.close()
    },
  }
}
