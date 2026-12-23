import { drizzle } from 'drizzle-orm/node-postgres'
import { sql } from 'drizzle-orm'
import type pg from 'pg'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { runSimulator } from '../../server/src/simulator.js'
import { CommitUnconfirmed, matchTransaction } from '../../server/src/transaction.js'
import { advanceMatch } from '../../server/src/writer.js'
import { isolatedMatch } from '../match-fixture.js'
import { verifyDatabase } from '../fixture.js'

let match: Awaited<ReturnType<typeof isolatedMatch>>
let pool: pg.Pool
let observer: pg.PoolClient
let db: typeof match.db

beforeEach(async () => {
  match = await isolatedMatch()
  observer = await match.pool.connect()
  pool = match.connect()
  await verifyDatabase(pool)
  db = drizzle(pool)
})

afterEach(async () => {
  await observer.query('rollback')
  observer.release(true)
  const started = performance.now()
  await pool.end()
  expect(performance.now() - started).toBeLessThan(2000)
  await match.close()
})

// Intercept only the next private fixture session, never a development connection.
// PostgreSQL still executes the actual transaction and owns all locks.
async function fault(command: 'begin' | 'rollback' | 'commit') {
  const client = await pool.connect()
  const pid = (await client.query('select pg_backend_pid() as id')).rows[0].id
  const query = client.query.bind(client)
  client.query = new Proxy(client.query, {
    apply(target, receiver, args) {
      const text = (args[0].text ?? args[0]).toLowerCase()
      if (text !== command) return Reflect.apply(target, receiver, args)
      if (command === 'begin') return query('begin; select pg_sleep(3.5)')
      if (command === 'rollback') return Promise.reject(new Error('Rollback unavailable'))
      return query('commit').then(() => {
        throw new Error('Lost acknowledgement')
      })
    },
  })
  client.release()
  return pid
}

async function checkReleased(pid: number) {
  await expect
    .poll(
      async () => {
        const result = await match.pool.query('select state from pg_stat_activity where pid=$1', [
          pid,
        ])
        return result.rowCount
      },
      { timeout: 3000 },
    )
    .toBe(0)
  expect(pool.totalCount).toBe(0)
  expect(pool.waitingCount).toBe(0)
  const locked = await observer.query(
    "select latest_seq from matches where id='demo' for update nowait",
  )
  return locked.rows[0].latest_seq
}

it('discards a timed-out BEGIN and shuts down without a leaked session', async () => {
  const pid = await fault('begin')
  const start = performance.now()
  await expect(advanceMatch(db, 'demo', 'auto')).rejects.toMatchObject({
    cause: { message: 'Query read timeout' },
  })
  expect(performance.now() - start).toBeLessThan(4500)
  expect(await checkReleased(pid)).toBe(0)
  await expect(advanceMatch(db, 'demo', 'auto')).resolves.toMatchObject({
    kind: 'committed',
    seq: 1,
  })
}, 12000)

it('cancels a blocked game read after acquiring the match lock and releases it', async () => {
  const pid = (await pool.query('select pg_backend_pid() as id')).rows[0].id
  await observer.query('begin')
  await observer.query('lock table games in access exclusive mode')
  try {
    const blocked = advanceMatch(db, 'demo', 'auto')
    const rejected = expect(blocked).rejects.toMatchObject({ cause: { code: '55P03' } })
    await expect
      .poll(
        async () => {
          const { rows } = await match.pool.query(
            "select count(*)::int as n from pg_locks where pid=$1 and relation='matches'::regclass and mode='RowShareLock' and granted",
            [pid],
          )
          return rows[0].n
        },
        { interval: 10, timeout: 700 },
      )
      .toBe(1)
    await rejected
    expect(await checkReleased(pid)).toBe(0)
  } finally {
    await observer.query('rollback')
  }
  await expect(advanceMatch(db, 'demo', 'auto')).resolves.toMatchObject({ seq: 1 })
})

it('bounds statements on the server before the client read deadline', async () => {
  const pid = (await pool.query('select pg_backend_pid() as id')).rows[0].id
  await expect(
    matchTransaction(db, async (tx) => tx.execute(sql`select pg_sleep(4)`)),
  ).rejects.toMatchObject({ cause: { code: '57014' } })
  expect(await checkReleased(pid)).toBe(0)
}, 10000)

it('keeps the original failure and restores full capacity after repeated failed rollbacks', async () => {
  for (let i = 0; i < pool.options.max! + 1; i++) {
    const pid = await fault('rollback')
    const original = new Error('Abort after allocation')
    await expect(
      matchTransaction(db, async (tx) => {
        await advanceMatch(tx, 'demo', 'auto')
        throw original
      }),
    ).rejects.toBe(original)
    expect(await checkReleased(pid)).toBe(0)
  }
  const clients = await Promise.all(Array.from({ length: pool.options.max! }, () => pool.connect()))
  try {
    expect(pool.waitingCount).toBe(0)
    await Promise.all(clients.map((client) => client.query('select 1')))
  } finally {
    for (const client of clients) client.release()
  }
  expect((await observer.query('select seq from balls')).rowCount).toBe(0)
  await expect(advanceMatch(db, 'demo', 'auto')).resolves.toMatchObject({ seq: 1 })
}, 15000)

it('rechecks the stored deadline after a lost commit reply without duplicating a ball', async () => {
  const pid = await fault('commit')
  const now = new Date(Date.now() + 60000)
  await expect(advanceMatch(db, 'demo', 'auto', now)).rejects.toBeInstanceOf(CommitUnconfirmed)
  expect(await checkReleased(pid)).toBe(1)
  await expect(advanceMatch(db, 'demo', 'auto', now)).resolves.toMatchObject({ kind: 'waiting' })
  await expect(advanceMatch(db, 'demo', 'auto', new Date(+now + 2500))).resolves.toMatchObject({
    seq: 2,
  })
  expect((await observer.query('select seq from balls order by seq')).rows).toEqual([
    { seq: 1 },
    { seq: 2 },
  ])
})

it('recovers the real simulator from lock cancellation and resumes normal cadence', async () => {
  const stop = new AbortController()
  const deadline = setTimeout(() => stop.abort(), 12000)
  const commits: number[] = []
  let failure: unknown
  await observer.query('begin')
  await observer.query('select id from matches for update')
  try {
    await runSimulator(async () => {
      try {
        const result = await advanceMatch(db, 'demo', 'auto')
        if (result.kind === 'committed') {
          commits.push(performance.now())
          if (commits.length === 2) stop.abort()
        }
        return result
      } catch (error) {
        failure = error
        await observer.query('rollback')
        throw error
      }
    }, stop.signal)
    expect(failure).toMatchObject({ cause: { code: '55P03' } })
    expect(commits).toHaveLength(2)
    expect(commits[1]! - commits[0]!).toBeGreaterThan(2000)
    expect(commits[1]! - commits[0]!).toBeLessThanOrEqual(3000)
    expect((await observer.query('select seq from balls order by seq')).rows).toEqual([
      { seq: 1 },
      { seq: 2 },
    ])
    expect(
      (await observer.query('select latest_seq from matches for update nowait')).rows[0].latest_seq,
    ).toBe(2)
  } finally {
    clearTimeout(deadline)
  }
}, 15000)
