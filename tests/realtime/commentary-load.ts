import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { drizzle } from 'drizzle-orm/node-postgres'
import { readBallBatch } from '../../server/src/replay.js'
import { runOne } from '../../server/src/commentary.js'
import { recentBalls } from '../../server/src/cache.js'
import { redisLink } from '../../server/src/redis.js'
import { fake, simulated } from '../commentary/fake.js'
import { fixture } from '../fixture.js'
import { eventually, type Cluster } from './cluster.js'
import { distribution } from './loopback.js'

export async function commentaryLoad(c: Cluster, mode: string) {
  assert(['normal', 'slow', 'failed'].includes(mode))
  const failed = mode === 'failed'
  const latency = mode === 'normal' ? 100 : 3400
  const settings = simulated(fake(latency, failed))
  const pool = c.connectPool()
  const db = drizzle(pool)
  const link = redisLink(fixture.redisUrl)
  await link.start()
  const cache = recentBalls(link, c.schema)
  const stop = new AbortController()
  const tasks: Promise<void>[] = []
  let errors = 0
  async function processBall(seq: number) {
    // Pin the initial wire projection for the full one-second delivery SLA.
    // Slow calls span the following commit and overlap the next claim.
    await delay(1000, undefined, { signal: stop.signal })
    const result = await runOne(db, settings, stop.signal, cache, seq)
    assert.equal(result.kind, failed ? 'pending' : 'ready')
  }
  return {
    offer(seq: number) {
      tasks.push(
        processBall(seq).catch(() => {
          errors++
        }),
      )
    },
    async verify(since: number, through: number) {
      await Promise.all(tasks)
      assert.equal(errors, 0)
      const ledger = await readBallBatch(db, 'demo', since, through)
      const count = through - since
      const { rows } = await pool.query('select outcome,latency_ms from ai_requests')
      assert.equal(rows.length, count)
      assert(rows.every((r) => r.outcome === (failed ? 'server' : 'ok')))
      assert(
        ledger.every((b) =>
          failed
            ? b.commentaryStatus === 'pending' && !b.commentary
            : b.commentaryStatus === 'ready' && b.commentary,
        ),
      )
      if (!failed) await eventually(async () => c.fans.every((f) => f.commentary.length >= count))
      for (const fan of c.fans) {
        assert.deepEqual(
          fan.commentary.toSorted((a, b) => a.seq - b.seq),
          failed
            ? []
            : ledger.map(({ matchId, seq, commentaryStatus, commentary }) => ({
                type: 'commentary',
                matchId,
                seq,
                commentaryStatus,
                commentary,
              })),
        )
      }
      console.log(
        JSON.stringify({
          mode,
          calls: rows.length,
          latency: distribution(rows.map((r) => r.latency_ms)),
          updates: c.fans.reduce((n, f) => n + f.commentary.length, 0),
        }),
      )
      return ledger.map((b) => ({ ...b, commentaryStatus: 'pending' as const, commentary: null }))
    },
    async close() {
      stop.abort()
      await Promise.all(tasks)
      await link.close()
      await pool.end()
    },
  }
}
