import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { authResponse, matchesResponse } from '@krikbuzz/shared'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { channel, redisLink } from '../../server/src/redis.js'
import { readBallBatch } from '../../server/src/replay.js'
import { createTestAccount, fixture } from '../fixture.js'
import { cluster, eventually, received, type Cluster } from '../realtime/cluster.js'
import { completeSession } from '../realtime/session.js'

let c: Cluster
const redis = redisLink(fixture.redisUrl)
beforeEach(async () => {
  c = await cluster()
})
afterEach(async () => {
  await c.close()
})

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
