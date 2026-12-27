import { randomBytes, randomUUID } from 'node:crypto'
import { buckets, prediction, type Bucket } from '@krikbuzz/shared'
import { drizzle } from 'drizzle-orm/node-postgres'
import { sql } from 'drizzle-orm'
import { SignJWT } from 'jose'
import { afterEach, expect, it } from 'vitest'
import { createApp } from '../../server/src/app.js'
import {
  readLeaderboard,
  settlePredictions,
  submitPrediction,
} from '../../server/src/predictions.js'
import { predictions, users } from '../../server/src/schema.js'
import { runSimulator } from '../../server/src/simulator.js'
import { advanceMatch, intervalMs } from '../../server/src/writer.js'
import { isolatedMatch } from '../match-fixture.js'

let match: Awaited<ReturnType<typeof isolatedMatch>>
let due: number
let seq: number
let ids: string[]
async function start(seed = 1, fansNeeded: number = buckets.length) {
  match = await isolatedMatch(seed)
  due = Date.now() + 60000
  seq = 0
  const fans = await match.db
    .insert(users)
    .values(
      Array.from({ length: fansNeeded }, () => ({
        email: randomUUID() + '@example.com',
        name: 'Fan',
        passwordHash: 'unused',
      })),
    )
    .returning({ id: users.id })
  ids = fans.map((f) => f.id)
}
afterEach(async () => match?.close())

async function play(through: number) {
  while (seq < through) {
    const step = await advanceMatch(match.db, 'demo', 'auto', new Date(due + seq * intervalMs))
    expect(step).toMatchObject({ kind: 'committed', seq: ++seq })
  }
}
function pick(over: number, innings: 1 | 2 = 1, bucket: Bucket = '0-5', gameId = 1) {
  return submitPrediction(match.db, 'demo', ids[0]!, { innings, over, bucket }, gameId)
}
const first = { innings: 1, over: 1, bucket: '0-5' } as const

async function waiter(pid: unknown) {
  // The holder is still in its transaction. Observe the actual conflicting
  // backend before allowing it to commit, without using sleep as a barrier.
  await expect
    .poll(
      async () =>
        (
          await match.pool.query(
            'select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))',
            [pid],
          )
        ).rowCount,
      { interval: 10, timeout: 650 },
    )
    .toBeGreaterThan(0)
}

it('queues distinct fans at the cutoff and accepts both after the first commits', async () => {
  await start()
  let second!: ReturnType<typeof pick>
  await match.db.transaction(async (tx) => {
    const { rows } = await tx.execute(sql`select pg_backend_pid() as pid`)
    expect(await submitPrediction(tx, 'demo', ids[0]!, first)).toMatchObject({ status: 'pending' })
    second = submitPrediction(match.db, 'demo', ids[1]!, first)
    await waiter(rows[0]!.pid)
    expect(await match.db.select().from(predictions)).toHaveLength(0)
  })
  expect(await second).toMatchObject({ status: 'pending' })
  expect(await pick(1)).toBe('duplicate')
  expect(await match.db.select().from(predictions)).toHaveLength(2)
})

it('lets a waiting duplicate commit after rollback of the first pick', async () => {
  await start()
  let duplicate!: ReturnType<typeof pick>
  await expect(
    match.db.transaction(async (tx) => {
      const { rows } = await tx.execute(sql`select pg_backend_pid() as pid`)
      await submitPrediction(tx, 'demo', ids[0]!, first)
      duplicate = pick(1)
      await waiter(rows[0]!.pid)
      throw new Error('Rollback fixture')
    }),
  ).rejects.toThrow('Rollback fixture')
  expect(await duplicate).toMatchObject({ status: 'pending' })
  expect(await match.db.select().from(predictions)).toHaveLength(1)
})

it('rejects committed repeats without waiting for the writer, preserving window checks', async () => {
  await start()
  expect(await pick(1)).toMatchObject({ status: 'pending' })
  await match.db.transaction(async (tx) => {
    await tx.execute(sql`select id from matches where id = 'demo' for update`)
    expect(await pick(1, 1, '11+')).toBe('duplicate')
    expect(await pick(1, 1, '0-5', 2)).toBe('closed')
  })
  await play(1)
  expect(await pick(1)).toBe('closed')
  expect(await match.db.select().from(predictions)).toMatchObject([{ bucket: '0-5' }])
})

it('makes progress through settlement while two full pools continuously submit picks', async () => {
  await start(1, 60)
  const a = match.connect()
  const b = match.connect()
  // Three HTTP sessions per hub with a listener and one dispatch slot.
  a.options.max = b.options.max = 3
  const hubs = [drizzle(a), drizzle(b)]
  let requests = 0
  let accepted = 0
  const stop = new AbortController()
  const ticks: { at: number; persisted: number; requests: number; seq: number }[] = []
  let failures = 0
  let over = 1
  async function stream(i: number) {
    let user = i
    while (!stop.signal.aborted) {
      const result = await submitPrediction(hubs[i % 2]!, 'demo', ids[user]!, { ...first, over }, 1)
      if (typeof result !== 'string') accepted++
      else if (result !== 'duplicate' && result !== 'closed') throw new Error('Missing match')
      requests++
      user = (user + 6) % ids.length
    }
  }
  const traffic = Promise.allSettled(Array.from({ length: 6 }, (_, i) => stream(i)))
  const deadline = setTimeout(() => stop.abort(), 24000)
  try {
    await expect.poll(() => accepted, { interval: 10 }).toBeGreaterThanOrEqual(12)
    await runSimulator(
      async () => {
        const step = await advanceMatch(match.db, 'demo', 'auto').catch((error: unknown) => {
          failures++
          const cause = error instanceof Error && error.cause ? error.cause : error
          const code = cause instanceof Error && 'code' in cause ? String(cause.code) : ''
          console.log(
            JSON.stringify({ writerError: /^[A-Z0-9]{5}$/.test(code) ? code : 'unknown' }),
          )
          throw error
        })
        if (step.kind === 'committed') {
          ticks.push({
            at: performance.now(),
            persisted: step.at.getTime(),
            requests,
            seq: step.seq,
          })
          over = 2
          if (step.seq === 7) stop.abort()
        }
        return step
      },
      stop.signal,
      { trace: true },
    )
  } finally {
    clearTimeout(deadline)
    stop.abort()
    const results = await traffic
    await Promise.all([a.end(), b.end()])
    expect(results.map((r) => r.status)).toEqual(Array(6).fill('fulfilled'))
  }
  // Report both clocks before checking retries. COMMIT acknowledgement can lag the stored ball.
  const intervals = ticks.slice(1).map((tick, i) => tick.at - ticks[i]!.at)
  const persisted = ticks.slice(1).map((tick, i) => tick.persisted - ticks[i]!.persisted)
  console.log(JSON.stringify({ requests, accepted, failures, intervals, persisted }))
  expect(failures).toBe(0)
  expect(ticks.map((t) => t.seq)).toEqual([1, 2, 3, 4, 5, 6, 7])
  for (const [i, tick] of ticks.slice(1).entries()) {
    expect(intervals[i]!).toBeLessThanOrEqual(3000)
    expect(persisted[i]!).toBeLessThanOrEqual(3000)
    expect(tick.requests).toBeGreaterThan(ticks[i]!.requests)
  }
  const rows = await match.db.select().from(predictions)
  expect(rows.filter((p) => p.over === 1).length).toBeGreaterThanOrEqual(12)
  expect(rows.some((p) => p.over === 2)).toBe(true)
  for (const p of rows) expect(p.status).toBe(p.over === 1 ? 'scored' : 'pending')
}, 30000)

it('guards strict picks and private reads, keeps guest ranks public and fails safely', async () => {
  await start()
  const key = randomBytes(32)
  const app = createApp({ db: match.db, check: async () => {}, close: async () => {} }, false, key)
  const token = async (exp: string) =>
    'Bearer ' +
    (await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(ids[0]!)
      .setIssuer('krikbuzz-live')
      .setAudience('krikbuzz-api')
      .setIssuedAt()
      .setExpirationTime(exp)
      .sign(key))
  const authorization = await token('1m')
  const expired = await token('-1m')
  const url = '/api/matches/demo'
  const post = (payload: object, headers: Record<string, string> = { authorization }, path = url) =>
    app.inject({ method: 'POST', url: path + '/predictions', payload, headers })
  const board = (headers = {}, path = url) => app.inject({ url: path + '/leaderboard', headers })
  try {
    expect((await post(first, {})).statusCode).toBe(401)
    expect((await post(first, { authorization: expired })).statusCode).toBe(401)
    expect((await board({ authorization: expired })).statusCode).toBe(401)
    for (const invalid of [
      { over: 0 },
      { over: 21 },
      { over: 1.5 },
      { over: '1' },
      { innings: 0 },
      { innings: '1' },
      { bucket: '0–5' },
      { bucket: '11+ ' },
      { bucket: 11 },
      { gameId: 1 },
      { userId: ids[1] },
    ]) {
      expect((await post({ ...first, ...invalid })).statusCode).toBe(400)
    }
    expect((await post(first, { authorization, 'x-game-id': '01' })).statusCode).toBe(400)
    expect((await post(first, { authorization, 'x-game-id': '2' })).statusCode).toBe(409)
    expect((await post(first, { authorization }, '/api/matches/other')).statusCode).toBe(404)
    expect((await board({}, '/api/matches/other')).statusCode).toBe(404)
    for (const closed of [{ over: 2 }, { over: 17 }, { innings: 2 }])
      expect((await post({ ...first, ...closed })).statusCode).toBe(409)
    const response = await post(first)
    expect(response.statusCode).toBe(201)
    expect(prediction.parse(response.json())).toMatchObject({
      ...first,
      gameId: 1,
      status: 'pending',
    })
    expect((await post({ ...first, bucket: '11+' })).json()).toEqual({ error: 'Already predicted' })
    expect((await board()).json()).toEqual({ leaderboard: [], gameId: 1, through: 0 })
    expect((await board({ authorization })).json().predictions).toEqual([response.json()])
    await play(6)
    expect((await post(first)).json()).toEqual({ error: 'Prediction window closed' })
    const guest = await board()
    expect(guest.headers['cache-control']).toBe('no-store')
    expect(guest.json()).toEqual({
      gameId: 1,
      through: 6,
      leaderboard: [{ rank: 1, userId: ids[0], name: 'Fan', points: 10 }],
    })
    await match.pool.query("update matches set status='paused'")
    expect((await post({ ...first, over: 2 })).statusCode).toBe(409)
    await match.pool.query('alter table matches rename to offline_matches')
    expect((await post(first)).statusCode).toBe(503)
    expect((await board()).statusCode).toBe(503)
  } finally {
    await app.close()
  }
})

it.each(['prediction', 'delivery'])(
  'serializes a first-ball race with %s holding the match lock',
  async (winner) => {
    await start(1971)
    const predict = (db: Parameters<typeof submitPrediction>[0]) =>
      submitPrediction(db, 'demo', ids[0]!, first)
    const tick = (db: Parameters<typeof advanceMatch>[0]) =>
      advanceMatch(db, 'demo', 'auto', new Date(due))
    const firstPick = winner === 'prediction'
    let blocked!: ReturnType<typeof predict> | ReturnType<typeof tick>
    await match.db.transaction(async (tx) => {
      const { rows } = await tx.execute(sql`select pg_backend_pid() as pid`)
      if (firstPick) expect(await predict(tx)).toMatchObject({ status: 'pending' })
      else expect(await tick(tx)).toMatchObject({ seq: 1 })
      blocked = firstPick ? tick(match.db) : predict(match.db)
      await waiter(rows[0]!.pid)
    })
    if (firstPick) expect(await blocked).toMatchObject({ seq: 1 })
    else expect(await blocked).toBe('closed')
    expect(await match.db.select().from(predictions)).toHaveLength(Number(firstPick))
    expect((await match.pool.query('select legal_balls,over_started from matches')).rows).toEqual([
      { legal_balls: 0, over_started: true },
    ])
  },
)

it.each([
  [795, 'wide'],
  [1971, 'noBall'],
] as const)('locks on an illegal opener with seed %i and stays locked', async (seed, type) => {
  await start(seed)
  await play(1)
  expect(await pick(1)).toBe('closed')
  expect(await pick(2)).toMatchObject({ status: 'pending' })
  await play(2)
  expect(
    (await match.pool.query('select extras_type,legal_balls from balls order by seq')).rows,
  ).toEqual([
    { extras_type: type, legal_balls: 0 },
    { extras_type: 'wide', legal_balls: 0 },
  ])
  expect(await pick(1)).toBe('closed')
  expect(await pick(2)).toBe('duplicate')
  expect(await pick(3)).toBe('closed')
})

it.each([
  [35, 5, '0-5', [10, 3, 0]],
  [92, 6, '6-10', [3, 10, 3]],
  [32, 10, '6-10', [3, 10, 3]],
  [7, 11, '11+', [0, 3, 10]],
] as const)(
  'counts extras and the last delivery for seed %i (%i runs)',
  async (seed, runs, bucket, awards) => {
    await start(seed)
    const results = await Promise.all(
      buckets.map((bucket, i) => submitPrediction(match.db, 'demo', ids[i]!, { ...first, bucket })),
    )
    expect(results).toMatchObject(buckets.map((bucket) => ({ bucket, status: 'pending' })))
    await play(6)
    expect((await readLeaderboard(match.db, 'demo'))?.leaderboard).toEqual([])
    await play(7)
    const rows = await match.db.select().from(predictions)
    for (const [i, userId] of ids.entries())
      expect(rows.find((p) => p.userId === userId)).toMatchObject({
        status: 'scored',
        actualRuns: runs,
        actualBucket: bucket,
        points: awards[i],
      })
  },
)

it('rolls back a failed settlement and never scores a prediction twice across connections', async () => {
  await start()
  await pick(1)
  await play(5)
  await match.pool.query(
    "alter table predictions add constraint fail_settlement check(status='pending')",
  )
  const closing = new Date(due + 5 * intervalMs)
  await expect(advanceMatch(match.db, 'demo', 'auto', closing)).rejects.toMatchObject({
    cause: { constraint: 'fail_settlement' },
  })
  expect(await readLeaderboard(match.db, 'demo', ids[0])).toMatchObject({
    through: 5,
    leaderboard: [],
    predictions: [{ status: 'pending', points: null }],
  })
  expect((await match.pool.query('select count(*)::int as n from balls')).rows[0].n).toBe(5)
  await match.pool.query('alter table predictions drop constraint fail_settlement')
  await play(6)
  const before = await match.db.select().from(predictions)
  const other = match.connect()
  try {
    const db = drizzle(other)
    await db.transaction((tx) =>
      settlePredictions(tx, 'demo', { gameId: 1, innings: 1, over: 1 }, false, new Date()),
    )
    expect(await advanceMatch(db, 'demo', 'auto', closing)).toMatchObject({ kind: 'waiting' })
    expect(await db.select().from(predictions)).toEqual(before)
    expect((await readLeaderboard(db, 'demo'))?.leaderboard).toMatchObject([{ points: 10 }])
  } finally {
    await other.end()
  }
})

it('closes both twentieth overs, settles the old game and rejects delayed picks across rollover', async () => {
  await start()
  await pick(1)
  await play(120)
  expect(await pick(20)).toMatchObject({ status: 'pending' })
  await play(121)
  expect(await pick(20)).toBe('closed')
  expect(await pick(1, 2)).toBe('closed')
  await play(126)
  expect(await pick(1, 2)).toMatchObject({ status: 'pending' })
  await play(244)
  expect(await pick(20, 2, '6-10')).toMatchObject({ status: 'pending' })
  await play(250)
  const board = await readLeaderboard(match.db, 'demo', ids[0])
  expect(board).toMatchObject({
    gameId: 2,
    through: 250,
    leaderboard: [],
    predictions: [
      { gameId: 1, innings: 2, over: 20, actualRuns: 8, points: 10 },
      { innings: 2, over: 1, points: 10 },
      { innings: 1, over: 20, points: 10 },
      { innings: 1, over: 1, points: 10 },
    ],
  })
  expect(await pick(1)).toBe('closed')
  expect(await pick(1, 1, '11+', 2)).toMatchObject({ gameId: 2, status: 'pending' })
}, 30000)

it('rechecks the game after waiting for a rollover and rejects an old game header', async () => {
  await start(53)
  await play(100)
  let stale!: ReturnType<typeof pick>
  await match.db.transaction(async (tx) => {
    const { rows } = await tx.execute(sql`select pg_backend_pid() as pid`)
    expect(await advanceMatch(tx, 'demo', 'auto', new Date(due + 100 * intervalMs))).toMatchObject({
      seq: 101,
    })
    stale = pick(1, 1, '11+', 1)
    await waiter(rows[0]!.pid)
  })
  expect(await stale).toBe('closed')
  expect(await pick(1, 1, '6-10', 2)).toMatchObject({ gameId: 2, status: 'pending' })
  expect(await match.db.select().from(predictions)).toHaveLength(1)
}, 30000)

it('scores truncated all-out and successful chase overs and voids unplayed overs', async () => {
  await start(53)
  await play(60)
  expect(await pick(11)).toMatchObject({ status: 'pending' })
  await play(61)
  expect(await pick(12)).toMatchObject({ status: 'pending' })
  await play(62)
  expect(await readLeaderboard(match.db, 'demo', ids[0])).toMatchObject({
    leaderboard: [{ points: 10 }],
    predictions: [
      { over: 12, status: 'void', points: null, actualRuns: null },
      { over: 11, status: 'scored', actualRuns: 0, points: 10 },
    ],
  })
  await play(99)
  expect(await pick(7, 2, '6-10')).toMatchObject({ status: 'pending' })
  await play(100)
  expect(await pick(8, 2)).toMatchObject({ status: 'pending' })
  await play(101)
  expect(await readLeaderboard(match.db, 'demo', ids[0])).toMatchObject({
    gameId: 2,
    leaderboard: [],
    predictions: [
      { over: 8, status: 'void', points: null, actualRuns: null },
      { over: 7, status: 'scored', actualRuns: 7, points: 10 },
      { innings: 1, status: 'void' },
      { innings: 1, status: 'scored' },
    ],
  })
}, 30000)
