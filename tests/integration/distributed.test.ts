import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { authResponse, leaderboardResponse, matchesResponse } from '@krikbuzz/shared'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { channel, redisLink } from '../../server/src/redis.js'
import { readBallBatch } from '../../server/src/replay.js'
import { submitPrediction } from '../../server/src/predictions.js'
import { createTestAccount, fixture } from '../fixture.js'
import { cluster, eventually, join, received, type Cluster } from '../realtime/cluster.js'
import { completeSession } from '../realtime/session.js'

let c: Cluster
const redis = redisLink(fixture.redisUrl)
beforeEach(async () => {
  c = await cluster()
})
afterEach(async () => {
  await c.close()
})

it('delivers while every request slot is blocked and rejects the queued late picks', async () => {
  const hub = await c.worker('A')
  const [fan] = await c.connect(hub.origin, 0)
  await eventually(
    async () =>
      (
        await c.pool.query(
          "select 1 from pg_stat_activity where application_name=$1 and query='LISTEN krikbuzz_balls' and state='idle'",
          [c.schema + '_A'],
        )
      ).rowCount === 1,
  )
  const tokens = await c.players(4)
  const blocker = await c.pool.connect()
  async function submit(token: string) {
    const response = await fetch(hub.origin + '/api/matches/demo/predictions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }),
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    })
    await response.body?.cancel()
    return response.status
  }
  let requests: Promise<number[]> | undefined
  try {
    await blocker.query('begin')
    await blocker.query('lock table users in access exclusive mode')
    const owner = (await blocker.query('select pg_backend_pid() as pid')).rows[0].pid
    requests = Promise.all(tokens.map(submit))
    // Three auth queries wait in PostgreSQL. The fourth waits for checkout.
    await eventually(async () => {
      const waiters = await c.pool.query(
        'select 1 from pg_stat_activity where application_name=$1 and $2=any(pg_blocking_pids(pid))',
        [c.schema + '_A', owner],
      )
      return waiters.rowCount === 3 && (await hub.status()).database.waiting >= 1
    }, 1500)
    await c.tick()
    await received(c.fans, 1)
    expect(completeSession(fan!, 0, 1)).toBe(true)
    expect((await hub.status()).database.total).toBe(5)
  } finally {
    await blocker.query('rollback')
    blocker.release()
    await requests
  }
  expect(await requests).toEqual([409, 409, 409, 409])
}, 15000)

it('reconnects the dispatch pool after losing a blocked watermark read', async () => {
  const hub = await c.worker('A')
  const [fan] = await c.connect(hub.origin, 0)
  const blocker = await c.pool.connect()
  try {
    await blocker.query('begin')
    await blocker.query('lock table matches in access exclusive mode')
    const owner = (await blocker.query('select pg_backend_pid() as pid')).rows[0].pid
    // Only interrupt this fixture's worker while it waits on our table lock.
    await eventually(async () => {
      const result = await c.pool.query(
        `select pg_terminate_backend(pid) as stopped from pg_stat_activity
         where application_name=$1 and $2=any(pg_blocking_pids(pid))
         and query like 'select "latest_seq" from "matches"%'`,
        [c.schema + '_A', owner],
      )
      return result.rows[0]?.stopped === true
    })
    await eventually(async () => (await hub.status()).matches.demo!.readFailures > 0)
    expect(fan!.cursor).toBe(0)
  } finally {
    await blocker.query('rollback')
    blocker.release()
  }
  await c.tick(2)
  await received(c.fans, 2)
  expect(completeSession(fan!, 0, 2)).toBe(true)
}, 15000)

it('continues delivery while the ranking read is blocked and retries it after cancellation', async () => {
  const a = await c.worker('A')
  const [fan] = await c.connect(a.origin, 0)
  const user = await createTestAccount(
    c.db,
    {
      email: randomUUID() + '@example.com',
      password: randomUUID(),
      name: 'Fan',
    },
    'fan',
  )
  await submitPrediction(c.db, 'demo', user!.id, { innings: 1, over: 1, bucket: '0-5' })
  await c.tick(5)
  const blocker = await c.pool.connect()
  try {
    await blocker.query('begin')
    await blocker.query('lock table users in access exclusive mode')
    await c.tick()
    // The worker has acquired its delivery and is waiting only for display names.
    const owner = (await blocker.query('select pg_backend_pid() as pid')).rows[0].pid
    const waiting = async () =>
      (
        await c.pool.query(
          `select pid from pg_stat_activity where application_name=$1
        and $2 = any(pg_blocking_pids(pid)) and query like '%as leaderboard%'`,
          [c.schema + '_A', owner],
        )
      ).rows[0]?.pid
    await eventually(async () => !!(await waiting()))
    await c.tick()
    await received(c.fans, 7)
    expect(fan!.boards).toHaveLength(0)
    const result = await blocker.query('select pg_cancel_backend($1) as cancelled', [
      await waiting(),
    ])
    expect(result.rows[0].cancelled).toBe(true)
  } finally {
    await blocker.query('rollback')
    blocker.release()
  }
  await eventually(async () => fan!.boards.length === 1)
  expect(fan!.boards[0]).toMatchObject({ through: 7, leaderboard: [{ points: 10 }] })
  expect(completeSession(fan!, 0, 7)).toBe(true)
}, 30000)

it('rejects duplicate picks across hubs and reconciles tied ranks after a lost Redis hint and reconnect', async () => {
  const options = { postgresHints: false, drop: [6] }
  const [a, b] = await Promise.all([
    c.worker('A', options),
    c.worker('B', options),
    c.worker('publisher'),
  ])
  const [returning] = await c.connect(a.origin, 0, 2)
  await c.connect(b.origin, 0)
  const sessions = await Promise.all(
    ['Asha', 'Kai', 'Kim', 'Dev'].map(async (name) => {
      const res = await fetch(a.origin + '/api/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name,
          email: randomUUID() + '@example.com',
          password: randomUUID(),
        }),
      })
      expect(res.status).toBe(201)
      return authResponse.parse(await res.json())
    }),
  )
  const path = '/api/matches/demo/'
  async function submit(origin: string, fan: number, bucket: string) {
    const res = await fetch(origin + path + 'predictions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + sessions[fan]!.token,
      },
      body: JSON.stringify({ innings: 1, over: 1, bucket }),
    })
    await res.body?.cancel()
    return res.status
  }
  const codes = await Promise.all([
    submit(a.origin, 0, '0-5'),
    submit(b.origin, 0, '0-5'),
    submit(a.origin, 1, '0-5'),
    submit(b.origin, 2, '6-10'),
    submit(b.origin, 3, '11+'),
  ])
  expect(codes.slice(0, 2).sort()).toEqual([201, 409])
  expect(codes.slice(2)).toEqual([201, 201, 201])
  await c.tick(5)
  await received(c.fans, 5)
  expect(c.fans.every((f) => !f.boards.length)).toBe(true)
  await returning!.disconnect()
  await c.tick()
  await c.drained(6)
  const live = c.fans.slice(1)
  await eventually(async () => live.every((f) => f.boards.length === 1))
  const expected = sessions
    .map(({ user: { name, id } }, i) => ({
      name,
      userId: id,
      points: [10, 10, 3, 0][i]!,
      rank: [1, 1, 3, 4][i]!,
    }))
    .sort((x, y) => y.points - x.points || x.userId.localeCompare(y.userId))
  for (const f of live) {
    expect(f.boards).toEqual([
      { type: 'leaderboard', matchId: 'demo', through: 6, gameId: 1, leaderboard: expected },
    ])
    expect(completeSession(f, 0, 6)).toBe(true)
  }
  await join([returning!], b.origin, 6)
  expect(completeSession(returning!, 0, 6, [{ since: 5, through: 6 }])).toBe(true)
  expect(returning!.boards).toEqual([])
  for (const hub of [a, b]) {
    const res = await fetch(hub.origin + path + 'leaderboard')
    expect(leaderboardResponse.parse(await res.json())).toEqual({
      gameId: 1,
      through: 6,
      leaderboard: expected,
    })
  }
  const mine = await fetch(b.origin + path + 'leaderboard', {
    headers: { authorization: 'Bearer ' + sessions[0]!.token },
  })
  expect(leaderboardResponse.parse(await mine.json()).predictions).toMatchObject([
    { bucket: '0-5', points: 10 },
  ])
  await c.tick(6)
  await received(c.fans, 12)
  await c.drained(12)
  expect(live.every((f) => f.boards.length === 1)).toBe(true)
}, 30000)

it('requires Redis on both hubs, fills a suppressed middle hint and rejects invalid or stale hints', async () => {
  const options = { postgresHints: false, pollMs: 60000, drop: [2] }
  const [a, b] = await Promise.all([c.worker('A', options), c.worker('B', options)])
  const hubs = [a, b]
  expect(a.pid).not.toBe(b.pid)
  expect(a.origin).not.toBe(b.origin)
  const snapshots = await Promise.all(
    hubs.map(async (h) =>
      matchesResponse.parse(await (await fetch(h.origin + '/api/matches')).json()),
    ),
  )
  expect(snapshots[0]).toEqual(snapshots[1])
  for (const hub of hubs) await c.connect(hub.origin, 0)
  await c.tick()
  await delay(400)
  expect(c.fans.map((f) => f.cursor)).toEqual([0, 0])
  await c.worker('publisher')
  await received(c.fans, 1)
  await c.tick()
  await c.drained(2)
  for (const h of hubs) await eventually(async () => (await h.status()).redisHints === 2)
  expect(c.fans.map((f) => f.cursor)).toEqual([1, 1])
  await c.tick()
  await received(c.fans, 3)
  await redis.start()
  try {
    for (const msg of [
      '{',
      '{"matchId":"demo","seq":-1}',
      'x'.repeat(257),
      ...[3, 2, 1, 9999, 3].map((seq) => JSON.stringify({ matchId: 'demo', seq })),
    ]) {
      expect(await redis.run((r) => r.publish(channel(c.schema), msg))).toBe(2)
    }
    for (const hub of hubs) {
      await eventually(async () => (await hub.status()).malformed === 3)
      expect((await hub.status()).matches.demo).toMatchObject({
        fans: 1,
        dispatched: 3,
        latest: 3,
        recovered: 0,
      })
    }
    await c.tick()
    await received(c.fans, 4)
    const ledger = await readBallBatch(c.db, 'demo', 0, 4)
    for (const f of c.fans) {
      expect(completeSession(f, 0, 4)).toBe(true)
      expect(f.receipts.map((r) => r.ball)).toEqual(ledger)
    }
  } finally {
    await redis.close()
  }
}, 30000)

it('reconciles a lost final hint on both hubs even after a failed range read', async () => {
  const options = { postgresHints: false, drop: [1], failRead: true }
  const [a, b] = await Promise.all([
    c.worker('A', options),
    c.worker('B', options),
    c.worker('publisher'),
  ])
  for (const h of [a, b]) await c.connect(h.origin, 0, 2)
  await c.tick()
  await c.drained(1)
  await received(c.fans, 1)
  for (const h of [a, b]) {
    expect(await h.status()).toMatchObject({
      active: 2,
      redisHints: 1,
      matches: { demo: { recovered: 1, readFailures: 1 } },
    })
  }
  expect(c.fans.every((f) => completeSession(f, 0, 1))).toBe(true)
}, 30000)

it('enforces simulation roles and the exact health contract on both APIs', async () => {
  const [a, b] = await Promise.all([c.worker('A'), c.worker('B')])
  const account = {
    name: 'Local fan',
    email: randomUUID() + '@example.com',
    password: randomUUID(),
  }
  const admin = {
    name: 'Local admin',
    email: randomUUID() + '@example.com',
    password: randomUUID(),
  }
  await createTestAccount(c.db, admin, 'admin')
  async function authenticate(origin: string, path: 'login' | 'signup', data: object) {
    const response = await fetch(origin + '/api/auth/' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(data),
    })
    expect(response.status).toBe(path === 'signup' ? 201 : 200)
    return authResponse.parse(await response.json())
  }
  const created = await authenticate(a.origin, 'signup', { ...account, role: 'admin' })
  expect(created.user.role).toBe('fan')
  const fan = await authenticate(b.origin, 'login', {
    email: account.email,
    password: account.password,
  })
  expect(fan.user.id === created.user.id).toBe(true)
  expect(fan.user.role).toBe('fan')
  const owner = await authenticate(a.origin, 'login', {
    email: admin.email,
    password: admin.password,
  })
  expect(owner.user.role).toBe('admin')
  let through = 0
  for (const { origin } of [a, b]) {
    const health = await fetch(origin + '/api/health')
    expect(health.status).toBe(200)
    expect(await health.text()).toBe('{"status":"ok"}')
    const simulate = (token?: string) =>
      fetch(origin + '/api/matches/demo/simulate', {
        method: 'POST',
        headers: token ? { authorization: 'Bearer ' + token } : {},
      })
    expect((await simulate()).status).toBe(401)
    expect((await simulate(fan.token)).status).toBe(403)
    // Both APIs share the same one-second writer cooldown.
    if (through) await delay(1100)
    const accepted = await simulate(owner.token)
    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toEqual({ seq: ++through })
  }
}, 30000)

it('shares admin sessions and atomic login/signup reservations across ports, including expiry', async () => {
  const options = { authWindowMs: 2000 }
  const [a, b] = await Promise.all([c.worker('A', options), c.worker('B', options)])
  const account = { email: randomUUID() + '@example.com', password: randomUUID(), name: 'Test' }
  await createTestAccount(c.db, account, 'admin')
  const login = await fetch(a.origin + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(account),
  })
  expect(login.status).toBe(200)
  const { token } = authResponse.parse(await login.json())
  const authorized = await fetch(b.origin + '/api/matches/demo/simulate', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token },
  })
  expect(authorized.status).toBe(200)
  const attempt = async (i: number) => {
    const hub = i % 2 ? a : b
    const res = await fetch(hub.origin + '/api/auth/' + (i % 3 ? 'login' : 'signup'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '192.0.2.' + i },
      body: '{}',
    })
    await res.body?.cancel()
    return res.status
  }
  for (let i = 0; i < 5; i++) expect(await attempt(i)).toBe(400)
  const results = await Promise.all(Array.from({ length: 24 }, (_, i) => attempt(i + 5)))
  expect(results.filter((code) => code === 400)).toHaveLength(14)
  expect(results.filter((code) => code === 429)).toHaveLength(10)
  expect(await attempt(30)).toBe(429)
  expect(await attempt(31)).toBe(429)
  await delay(2100)
  expect(await attempt(32)).toBe(400)
  expect(await attempt(33)).toBe(400)
}, 30000)

it('isolates a blocked socket and releases database sessions and subscriptions across hub restarts', async () => {
  const [a, b] = await Promise.all([
    c.worker('A', { slow: true }),
    c.worker('B'),
    c.worker('publisher'),
  ])
  const [slow] = await c.connect(a.origin, 0)
  const closed = once(slow!.socket!, 'close')
  slow!.socket!.pause()
  await a.status('cork')
  const healthy = [...(await c.connect(a.origin, 0)), ...(await c.connect(b.origin, 0))]
  try {
    await c.tick(8)
    await received(healthy, 8)
    expect((await a.status()).slow).toBe(1)
  } finally {
    await a.status('uncork')
    slow!.socket!.resume()
  }
  expect((await closed)[0]).toBe(1013)
  await c.drained(8)
  await a.stop()
  const link = redisLink(fixture.redisUrl)
  await link.start()
  const subscribers = () =>
    link.run(async (r) => (await r.pubSubNumSub(channel(c.schema)))[channel(c.schema)])
  const sessions = async () =>
    (
      await c.pool.query(
        'SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name=$1',
        [c.schema + '_A'],
      )
    ).rows[0].n
  try {
    for (let i = 0; i < 2; i++) {
      await eventually(async () => (await subscribers()) === 1 && (await sessions()) === 0)
      await c.tick()
      await received(healthy.slice(1), 9 + i * 2)
      const next = await c.worker('A')
      const fresh = await c.connect(next.origin, 9 + i * 2)
      expect(await subscribers()).toBe(2)
      expect(await sessions()).toBeGreaterThan(0)
      await c.tick()
      await received([...fresh, healthy[1]!], 10 + i * 2)
      await next.stop()
    }
    await eventually(async () => (await subscribers()) === 1 && (await sessions()) === 0)
    expect(completeSession(healthy[1]!, 0, 12)).toBe(true)
  } finally {
    await link.close()
  }
}, 45000)
