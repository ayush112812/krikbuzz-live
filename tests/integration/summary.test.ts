import { drizzle } from 'drizzle-orm/node-postgres'
import { it, expect, afterEach, beforeEach } from 'vitest'
import { summaryPage } from '@krikbuzz/shared'
import {
  claimSummary,
  finishSummary,
  runSummary,
  summarySettings,
} from '../../server/src/summary-worker.js'
import { redisLink, summaryChannel } from '../../server/src/redis.js'
import { fixture } from '../fixture.js'
import { syntheticWorker } from '../ai/summary.js'
import { cluster, eventually, type Cluster } from '../realtime/cluster.js'

let c: Cluster
const signal = new AbortController().signal
const settings = syntheticWorker()
beforeEach(async () => {
  c = await cluster()
})
afterEach(async () => {
  await c.close()
})
async function expire() {
  await c.pool.query("update innings_summaries set available_at=now()-interval '1 second'")
  await c.pool.query("update ai_requests set started_at=now()-interval '35 seconds'")
}
it('fences stale owners and publishes one committed recap on each hub after rollover', async () => {
  await c.tick(130)
  const other = c.connectPool()
  const redis = redisLink(fixture.redisUrl)
  try {
    const claims = await Promise.all([
      claimSummary(c.db, settings),
      claimSummary(drizzle(other), settings),
    ])
    expect(claims.map((x) => x.kind).sort()).toEqual(['claimed', 'idle'])
    const lost = claims.find((j) => j.kind === 'claimed')!
    await expire()
    const current = await claimSummary(drizzle(other), settings)
    if (current.kind !== 'claimed') throw new Error('Missing lease')
    expect(await finishSummary(c.db, lost, signal)).toBe('stale')
    await c.tick(137)
    const [a, b] = await Promise.all([c.worker('A'), c.worker('B')])
    await Promise.all([c.connect(a.origin, 267), c.connect(b.origin, 267)])
    const path = '/api/matches/demo/summaries'
    const page = async (origin: string, suffix = '') =>
      summaryPage.parse(await (await fetch(origin + path + suffix)).json()).summaries
    expect((await page(a.origin)).map((s) => s.innings)).toEqual([2, 1])
    expect((await fetch(a.origin + path + '?before=-1')).status).toBe(400)
    expect((await fetch(a.origin + path.replace('demo', 'unknown'))).status).toBe(404)
    expect(await finishSummary(c.db, current, signal)).toBe('ready')
    await redis.start()
    for (let i = 0; i < 2; i++) await redis.run((r) => r.publish(summaryChannel(c.schema), 'demo'))
    await eventually(async () => c.fans.every((f) => f.summaries.length === 1))
    expect(await runSummary(c.db, settings, signal)).toBe('ready')
    await eventually(async () => c.fans.every((f) => f.summaries.length === 2))
    const [second, first] = await page(b.origin)
    for (const fan of c.fans) {
      expect(fan.cursor).toBe(267)
      expect(fan.errors).toBe(0)
      expect(fan.summaries).toEqual([first, second])
    }
    expect(first).toMatchObject({ status: 'ready', gameId: 1, innings: 1, finalSeq: current.seq })
    expect(first!.highlights).toHaveLength(3)
    expect(second).toMatchObject({ status: 'ready', gameId: 1, innings: 2 })
    expect(await page(a.origin, '?before=' + second!.finalSeq)).toEqual([first])
    expect(await runSummary(c.db, settings, signal)).toBe('idle')
    expect(
      (
        await c.pool.query(
          "select count(*)::int n from ai_requests where feature='summary' and input_tokens=300",
        )
      ).rows[0].n,
    ).toBe(3)
  } finally {
    await redis.close()
    await other.end()
  }
}, 45000)
it('retains unreviewed scores, delays retries, and stops after three attempts', async () => {
  await c.tick(130)
  for (let i = 1; i <= 3; i++) {
    expect(await runSummary(c.db, syntheticWorker(0, 'server'), signal)).toBe(
      i === 3 ? 'failed' : 'delayed',
    )
    expect(await runSummary(c.db, settings, signal)).toBe('idle')
    await expire()
  }
  expect((await c.pool.query('select * from innings_summaries')).rows[0]).toMatchObject({
    attempts: 3,
    summary: null,
    highlights: null,
    status: 'failed',
    position: 1,
  })
}, 20000)
it('requires explicit historical selection and reserves budget before calling', async () => {
  await c.tick(130)
  const seq = (
    await c.pool.query(
      "update innings_summaries set created_at=now()-interval '2 days' returning final_seq",
    )
  ).rows[0].final_seq
  expect(await runSummary(c.db, settings, signal)).toBe('idle')
  expect(
    await runSummary(
      c.db,
      summarySettings(settings.provider, { AI_SUMMARY_TPM: '1' }),
      signal,
      seq,
    ),
  ).toBe('limited')
  expect((await c.pool.query('select * from ai_requests')).rowCount).toBe(0)
  await expire()
  expect(await runSummary(c.db, syntheticWorker(0, 'credentials'), signal, seq)).toBe('failed')
  expect((await c.pool.query('select * from innings_summaries')).rows[0].attempts).toBe(1)
}, 20000)
it('records a timeout and fences an expired final attempt without another charge', async () => {
  await c.tick(130)
  const slow = syntheticWorker(1000)
  expect(await runSummary(c.db, { ...slow, timeout: 10 }, signal)).toBe('delayed')
  expect((await c.pool.query('select outcome from ai_requests')).rows[0].outcome).toBe('timeout')
  for (let i = 0; i < 2; i++) {
    await expire()
    expect((await claimSummary(c.db, settings)).kind).toBe('claimed')
  }
  await expire()
  expect(await runSummary(c.db, settings, signal)).toBe('failed')
  expect((await c.pool.query('select * from ai_requests')).rowCount).toBe(3)
}, 20000)
it('does not publish a changed player attribution even if the total still matches', async () => {
  await c.tick(130)
  await c.pool.query("update balls set batter='P. Das' where seq=1")
  expect(await runSummary(c.db, settings, signal)).toBe('failed')
  expect((await c.pool.query('select * from ai_requests')).rowCount).toBe(0)
}, 20000)
it('finishes the newer innings first and refuses gaps before reserving', async () => {
  await c.tick(267)
  expect(await runSummary(c.db, settings, signal)).toBe('ready')
  await c.pool.query('delete from balls where seq=3')
  expect(await runSummary(c.db, settings, signal)).toBe('failed')
  expect(
    (await c.pool.query('select innings,status from innings_summaries order by position')).rows,
  ).toEqual([
    { innings: 2, status: 'ready' },
    { innings: 1, status: 'failed' },
  ])
  expect((await c.pool.query('select * from ai_requests')).rowCount).toBe(1)
}, 25000)
