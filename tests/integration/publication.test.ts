import { fileURLToPath } from 'node:url'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { cacheKeys } from '../../server/src/cache.js'
import { publicationStatus, startPublisher } from '../../server/src/publisher.js'
import { channel, redisLink, type RedisLink } from '../../server/src/redis.js'
import { readBallBatch } from '../../server/src/replay.js'
import { advanceMatch, intervalMs } from '../../server/src/writer.js'
import { fixture } from '../fixture.js'
import { isolatedMatch } from '../match-fixture.js'
import { cluster, eventually, received, type Cluster } from '../realtime/cluster.js'
import { completeSession } from '../realtime/session.js'
import { outage } from '../realtime/outage.js'

let c: Cluster
let observer: RedisLink
let hints: number[]
beforeEach(async () => {
  c = await cluster()
  hints = []
  observer = redisLink(fixture.redisUrl, async (client) => {
    await client.subscribe(channel(c.schema), (raw) => hints.push(JSON.parse(raw).seq))
  })
  await observer.start()
  expect(observer.status().ready).toBe(true)
})
afterEach(async () => {
  await observer.close()
  await c.close()
})

it('upgrades existing null history once, serializes a concurrent writer and resumes genuine pending work', async () => {
  await c.tick(130)
  const old = await isolatedMatch(1, c.schema)
  const migration = readMigrationFiles({
    migrationsFolder: fileURLToPath(new URL('../../server/drizzle/', import.meta.url)),
  })[3]!
  const through = 130
  const client = await old.pool.connect()
  const worker = () => startPublisher(old.pool, fixture.redisUrl, c.schema)
  let publisher: ReturnType<typeof worker> | undefined
  try {
    const facts = await readBallBatch(c.db, 'demo', 0, through)
    const summaries = (await old.pool.query('select * from innings_summaries')).rows
    expect(summaries).toHaveLength(1)
    await client.query('BEGIN')
    for (const sql of migration.sql) await client.query(sql)
    const next = new Date(Date.parse(facts.at(-1)!.createdAt) + intervalMs)
    const blocked = advanceMatch(old.db, 'demo', 'auto', next)
    await eventually(
      async () =>
        (
          await client.query(
            "select 1 from pg_locks where relation='matches'::regclass and not granted",
          )
        ).rowCount! > 0,
    )
    await client.query('COMMIT')
    expect(await blocked).toMatchObject({ kind: 'committed', seq: 131 })
    expect((await publicationStatus(old.pool))[0]).toMatchObject({
      cutover: 130,
      backlog: 1,
      published: null,
    })
    publisher = worker()
    await eventually(async () => (await publicationStatus(old.pool))[0]?.published === 131)
    await publisher.close()
    expect(await advanceMatch(old.db, 'demo', 'auto', new Date(+next + intervalMs))).toMatchObject({
      seq: 132,
    })
    publisher = worker()
    await eventually(async () => (await publicationStatus(old.pool))[0]?.published === 132)
    expect(hints).toEqual([131, 132])
    expect(
      (await old.pool.query('select seq from balls where published_at is not null order by seq'))
        .rows,
    ).toEqual([{ seq: 131 }, { seq: 132 }])
    expect(await readBallBatch(old.db, 'demo', 0, through)).toEqual(facts)
    expect((await old.pool.query('select * from innings_summaries')).rows).toEqual(summaries)
  } finally {
    client.release(true)
    await publisher?.close()
    await old.close()
  }
}, 30000)

it.each(['before', 'after'] as const)(
  'retries a publisher process crash %s Redis and coordinates two replacements',
  async (stage) => {
    const api = await c.worker('A')
    await c.connect(api.origin, 0)
    await c.tick(3)
    const facts = await readBallBatch(c.db, 'demo', 0, 3)
    const dead = await c.worker('publisher', { crash: stage })
    expect((await dead.exited)[0]).toBe(42)
    await dead.stop()
    expect(await c.progress()).toMatchObject({ published: null, backlog: 3 })
    expect(hints).toEqual(stage === 'before' ? [] : [1])
    const [first, second] = await Promise.all([c.worker('publisher'), c.worker('publisher')])
    expect(first.pid).not.toBe(second.pid)
    await c.drained(3)
    await c.tick(6)
    await c.drained(9)
    await received(c.fans, 9)
    const ledger = await readBallBatch(c.db, 'demo', 0, 9)
    expect(ledger.slice(0, 3)).toEqual(facts)
    expect(hints).toEqual([...(stage === 'after' ? [1] : []), 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(completeSession(c.fans[0]!, 0, 9)).toBe(true)
    expect(c.fans[0]!.receipts.map((r) => r.ball)).toEqual(ledger)
  },
  45000,
)

it('retains work on a rejected Redis script, releases every query slot and drains concurrent commits', async () => {
  const link = redisLink(fixture.redisUrl)
  await link.start()
  const keys = cacheKeys(c.schema, 'demo')
  await link.run((r) => r.set(keys.index, 'wrong type', { EX: 30 }))
  await c.tick()
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  let waiting = false
  const pool = c.connectPool()
  const publisher = startPublisher(pool, fixture.redisUrl, c.schema, {
    async beforePublish(seq) {
      if (seq === 1) {
        waiting = true
        await held
      }
    },
  })
  try {
    await eventually(async () => waiting)
    expect(pool.totalCount - pool.idleCount).toBeLessThanOrEqual(1)
    await c.tick(2)
    release()
    await eventually(async () => publisher.status().failures > 0)
    expect(hints).toEqual([])
    expect(await c.progress()).toMatchObject({ backlog: 3, published: null })
    await link.run((r) => r.del(keys.index))
    await c.drained(3)
    expect(hints).toEqual([1, 2, 3])
    expect((await readBallBatch(c.db, 'demo', 0, 3)).map((b) => b.seq)).toEqual([1, 2, 3])
  } finally {
    release()
    await publisher.close()
    await pool.end()
    await link.close()
  }
}, 15000)

it('retries a PostgreSQL lock timeout without advancing publication', async () => {
  await c.tick(2)
  const facts = await readBallBatch(c.db, 'demo', 0, 2)
  const pool = c.connectPool()
  pool.options.options += ' -c lock_timeout=100ms'
  const lock = await c.pool.connect()
  await lock.query('BEGIN')
  await lock.query('LOCK TABLE balls IN ACCESS EXCLUSIVE MODE')
  const publisher = startPublisher(pool, fixture.redisUrl, c.schema)
  try {
    await eventually(async () => publisher.status().timeouts > 0)
    expect(hints).toEqual([])
    await lock.query('ROLLBACK')
    await c.drained(2)
    expect(hints).toEqual([1, 2])
    expect(await readBallBatch(c.db, 'demo', 0, 2)).toEqual(facts)
  } finally {
    lock.release(true)
    await publisher.close()
    await pool.end()
  }
}, 15000)

it('recovers a real Redis restart with committed backlog, fail-closed auth and live viewers', async () => {
  expect(await outage()).toMatchObject({ peakBacklog: 3, backlog: 0, receipts: 30, overBudget: 0 })
}, 60000)
