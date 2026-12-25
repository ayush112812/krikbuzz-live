import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { drizzle } from 'drizzle-orm/node-postgres'
import { submitPrediction } from '../../server/src/predictions.js'
import { users } from '../../server/src/schema.js'
import { runSimulator } from '../../server/src/simulator.js'
import { databaseTimeout } from '../../server/src/transaction.js'
import { advanceMatch } from '../../server/src/writer.js'
import { isolatedMatch } from '../match-fixture.js'
import { prefill } from '../realtime/loopback.js'

// Seed 1 reaches the last over at 244 and ends the chase at 250.
// Hold the match across that deadline and observe the actual waiting backends.
const c = await isolatedMatch()
const peers = [c.connect(), c.connect()]
const stop = new AbortController()
const timer = setTimeout(() => stop.abort(), 35000)
const accepted: number[] = []
let timeouts = 0
const holder = await c.pool.connect()
const waiting = async () =>
  c.pool.query(
    `
select coalesce(max(extract(epoch from clock_timestamp()-waitstart)*1000),0)::float8 ms
 from pg_locks where not granted and $1=any(pg_blocking_pids(pid))`,
    [pid],
  )
const pid = (await holder.query('select pg_backend_pid() pid')).rows[0].pid
try {
  await prefill(c.db, 244)
  const [user, other] = await c.db
    .insert(users)
    .values(
      ['A', 'B'].map((name) => ({
        name,
        email: randomUUID() + '@example.com',
        passwordHash: 'fixture',
      })),
    )
    .returning()
  const pick = { innings: 2, over: 20, bucket: '6-10' } as const
  assert.equal(
    ((await submitPrediction(c.db, 'demo', user!.id, pick, 1)) as { status: string }).status,
    'pending',
  )
  await prefill(c.db, 5, 244)
  const loops = peers.map((pool, i) => {
    const db = drizzle(pool)
    return runSimulator(
      async () => {
        try {
          const result = await advanceMatch(db, 'demo', 'auto')
          if (result.kind === 'committed') {
            accepted.push(result.seq)
            if (result.seq >= 251) stop.abort()
          }
          return result
        } catch (e) {
          if (databaseTimeout(e)) timeouts++
          throw e
        }
      },
      stop.signal,
      { standby: i === 1, trace: true },
    )
  })
  const untilDue = (
    await holder.query(
      'select extract(epoch from next_due_at-clock_timestamp())*1000 ms from matches',
    )
  ).rows[0].ms
  await sleep(Math.max(0, Number(untilDue) - 100))
  await holder.query('begin')
  await holder.query('select id from matches for update')
  let maxWait = 0
  const deadline = performance.now() + 2000
  while (!timeouts && performance.now() < deadline) {
    maxWait = Math.max(maxWait, (await waiting()).rows[0].ms)
    await sleep(10)
  }
  const late = submitPrediction(c.db, 'demo', other!.id, pick, 1)
  await sleep(55)
  await holder.query('commit')
  await Promise.all(loops)
  assert.equal(await late, 'closed')
  const gaps = (
    await c.pool
      .query(`select seq,game_id,innings,extract(epoch from created_at-lag(created_at) over(order by seq))*1000 as gap
 from balls where seq>=249 order by seq`)
  ).rows
  const picks = (await c.pool.query('select game_id,status,actual_runs,points from predictions'))
    .rows
  console.log(JSON.stringify({ maxObservedLockWaitMs: maxWait, timeouts, accepted, gaps, picks }))
  assert(maxWait > 0 && timeouts > 0)
  assert.deepEqual(accepted, [250, 251])
  assert.deepEqual(
    gaps.map((r) => [r.game_id, r.innings]),
    [
      [1, 2],
      [1, 2],
      [2, 1],
    ],
  )
  assert(gaps.slice(1).every((r) => Number(r.gap) > 0 && Number(r.gap) <= 3000))
  assert.deepEqual(picks, [{ game_id: 1, status: 'scored', actual_runs: 8, points: 10 }])
} finally {
  clearTimeout(timer)
  stop.abort()
  holder.release(true)
  await Promise.all(peers.map((p) => p.end()))
  await c.close()
}
