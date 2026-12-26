import { ballsResponse, type PublicBall } from '@krikbuzz/shared'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { cacheKeys, capacity, recentBalls } from '../../server/src/cache.js'
import { redisLink } from '../../server/src/redis.js'
import { readBallBatch } from '../../server/src/replay.js'
import { fixture } from '../fixture.js'
import { cluster, type Cluster } from '../realtime/cluster.js'

let c: Cluster
const link = redisLink(fixture.redisUrl)
let cache: ReturnType<typeof recentBalls>
let api: Awaited<ReturnType<typeof startApi>>
let keys: ReturnType<typeof cacheKeys>
let history: PublicBall[]
const startApi = () => c.worker('A')
const last = capacity + 1

beforeAll(async () => {
  c = await cluster()
  await link.start()
  cache = recentBalls(link, c.schema)
  keys = cacheKeys(c.schema, 'demo')
  // Start with a backlog, then keep publishing during fixture generation as in live play.
  // A cold drain of all 1,001 rows made cache correctness depend on Docker I/O speed.
  const backlog = Math.floor(last / 2)
  await c.tick(backlog)
  const publisher = await c.worker('publisher')
  await c.tick(last - backlog)
  history = []
  while (history.length < last)
    history.push(...(await readBallBatch(c.db, 'demo', history.length, last)))
  await c.drained(last)
  await publisher.stop()
  api = await startApi()
}, 120000)
afterAll(async () => {
  await link.close()
  await c?.close()
})

async function replay(since: number, hit: boolean) {
  const before = (await api.status()).cache!
  const response = await fetch(api.origin + '/api/matches/demo/balls?since=' + since)
  const { balls } = ballsResponse.parse(await response.json())
  expect(balls).toEqual(history.slice(since))
  const after = (await api.status()).cache!
  expect(after.hits - before.hits).toBe(hit ? 1 : 0)
  expect(after.misses - before.misses).toBe(!hit && last - since <= capacity ? 1 : 0)
}

it('bounds both keys and uses the complete cache across games, with PostgreSQL for longer requests', async () => {
  expect(await link.run((r) => r.zCard(keys.index))).toBe(capacity)
  expect(await link.run((r) => r.hLen(keys.data))).toBe(capacity)
  expect(await link.run((r) => r.hExists(keys.data, '1'))).toBeFalsy()
  expect(history[1]!.gameId).not.toBe(history.at(-1)!.gameId)
  await replay(1, true)
  await replay(0, false)
  const [fan] = await c.connect(api.origin, last - 3, 1, last)
  expect(fan!.receipts.map((r) => r.ball)).toEqual(history.slice(-3))
  expect((await api.status()).cache!.hits).toBe(2)
}, 20000)

it.each([
  'middle',
  'tail',
  'missing hash',
  'missing member',
  'wrong match',
  'game',
  'score',
  'sequence',
  'order',
  'JSON',
])('returns authoritative HTTP facts after a cache defect in %s', async (fault) => {
  const ball = history.at(-2)!
  const seq = String(ball.seq)
  const replace = (data: Partial<PublicBall>) =>
    link.run((r) => r.hSet(keys.data, seq, JSON.stringify({ ...ball, ...data })))
  switch (fault) {
    case 'middle':
    case 'tail': {
      const target = fault === 'tail' ? String(last) : seq
      await link.run((r) => r.zRem(keys.index, target))
      await link.run((r) => r.hDel(keys.data, target))
      break
    }
    case 'missing hash':
      await link.run((r) => r.hDel(keys.data, seq))
      break
    case 'missing member':
      await link.run((r) => r.zRem(keys.index, seq))
      break
    case 'wrong match':
      await replace({ matchId: 'other' })
      break
    case 'game':
      await replace({ gameId: 1 })
      break
    case 'score':
      await replace({ score: { ...ball.score, runs: ball.score.runs + 1 } })
      break
    case 'sequence':
      await replace({ seq: last })
      break
    case 'order':
      await link.run((r) => r.zAdd(keys.index, { score: last + 1, value: seq }))
      break
    case 'JSON':
      await link.run((r) => r.hSet(keys.data, seq, '{'))
      break
  }
  await replay(last - 3, false)
  for (const row of history.slice(-3)) await cache.write(row)
  await replay(last - 3, true)
})

it('keeps one stable member during commentary enrichment and a stale publication retry', async () => {
  const prior = history.at(-1)!
  const ready: PublicBall = { ...prior, commentaryStatus: 'ready', commentary: 'Fixture line' }
  await c.pool.query("update balls set commentary_status='ready',commentary=$1 where seq=$2", [
    ready.commentary,
    last,
  ])
  history[last - 1] = ready
  await replay(last - 3, false)
  const count = await link.run((r) => r.zCard(keys.index))
  await cache.write(ready)
  await cache.write(prior)
  expect(await link.run((r) => r.zCard(keys.index))).toBe(count)
  expect(await link.run((r) => r.hLen(keys.data))).toBe(count)
  await replay(last - 3, true)
})

it('falls back on key eviction and removes orphan hash fields on the next population', async () => {
  await link.run((r) => r.del(keys.index))
  await replay(last - 3, false)
  await cache.write(history.at(-1)!)
  expect(await link.run((r) => r.hLen(keys.data))).toBe(1)
  await link.run((r) => r.del(keys.data))
  const [fan] = await c.connect(api.origin, last - 3, 1, last)
  expect(fan!.receipts.map((r) => r.ball)).toEqual(history.slice(-3))
  await replay(last - 3, false)
  await cache.write(history.at(-1)!)
  await replay(last - 1, true)
})
