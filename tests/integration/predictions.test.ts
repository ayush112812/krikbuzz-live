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
import { advanceMatch, intervalMs } from '../../server/src/writer.js'
import { isolatedMatch } from '../match-fixture.js'

let match: Awaited<ReturnType<typeof isolatedMatch>>
let due: number
let seq: number
let ids: string[]
async function start(seed = 1) {
  match = await isolatedMatch(seed)
  due = Date.now() + 60000
  seq = 0
  const fans = await match.db
    .insert(users)
    .values(
      buckets.map(() => ({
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
      // Observe the real waiter before releasing the winner. No sleep decides the race.
      await expect
        .poll(
          async () =>
            (
              await match.pool.query(
                'select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))',
                [rows[0]!.pid],
              )
            ).rowCount,
          { interval: 10, timeout: 650 },
        )
        .toBeGreaterThan(0)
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
