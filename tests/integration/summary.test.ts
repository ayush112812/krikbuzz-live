import { activate } from '../../server/src/recovery.js'
import { correctedFailures } from '../../server/src/summaries.js'
import { groqProvider, meteredModeration } from '../../server/src/groq.js'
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
it('replays four invalid 200s and a capped 400 without disabling moderation or the next recap', async () => {
  const model = 'openai/gpt-oss-20b'
  const env = { AI_PROFILE: 'continuous', AI_GROQ_DAILY_CENTS: '15', AI_SUMMARY_RPM: '10' }
  let attempts = 0,
    chat = 0
  const provider = groqProvider('fixture', model, async (_, init) => {
    const req = JSON.parse(String(init?.body))
    const format = req.response_format.json_schema
    if (format.name === 'chat_moderation') {
      chat++
      const content = chat === 1 ? '{"decision":"allow"}' : '{}'
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] })
    }
    attempts++
    const usage = {
      prompt_tokens: attempts < 4 ? 370 : 377,
      completion_tokens: [132, 265, 282, 131, 384, 62][attempts - 1],
    }
    if (attempts === 5) {
      expect(req.max_completion_tokens).toBe(384)
      return Response.json(
        { error: { type: 'invalid_request_error', code: 'json_validate_failed' }, usage },
        { status: 400 },
      )
    }
    const valid = Object.fromEntries(
      Object.entries(format.schema.properties as Record<string, { enum: string[] }>).map(
        ([k, v]) => [k, v.enum[0]],
      ),
    )
    const content = JSON.stringify(attempts <= 4 ? { ...valid, highlights: 'AAA' } : valid)
    return Response.json({
      model,
      usage,
      choices: [{ finish_reason: 'stop', message: { content } }],
    })
  })
  const config = summarySettings(provider, env)
  await c.tick(130)
  for (const status of ['delayed', 'delayed', 'failed']) {
    expect(await runSummary(c.db, config, signal)).toBe(status)
    await expire()
  }
  await c.tick(137)
  for (let n = 0; n < 2; n++) {
    expect(await runSummary(c.db, config, signal)).toBe('delayed')
    await expire()
  }
  const review = meteredModeration(c.db, provider, env)
  expect(await review('Nice bowling', signal)).toEqual({ decision: 'allow' })
  await expect(review('New review', signal)).rejects.toMatchObject({ kind: 'invalid' })
  expect(await runSummary(c.db, config, signal)).toBe('ready')
  expect(attempts).toBe(6)
  expect(chat).toBe(2)
  const { rows } = await c.pool.query(
    'select outcome,output_tokens,cooldown,finished_at from ai_requests order by finished_at',
  )
  expect(rows.map((r) => r.outcome)).toEqual([
    'invalid',
    'invalid',
    'invalid',
    'invalid',
    'invalid',
    'ok',
    'invalid',
    'ok',
  ])
  expect(rows.map((r) => r.output_tokens)).toEqual([132, 265, 282, 131, 384, null, null, 62])
  expect(rows.every((r) => r.cooldown === null && r.finished_at)).toBe(true)
  expect(
    (await c.pool.query('select status,attempts from innings_summaries order by final_seq')).rows,
  ).toEqual([
    { status: 'failed', attempts: 3 },
    { status: 'ready', attempts: 3 },
  ])
}, 45000)

it('recovers one eligible failure once across workers and moves only its publication position', async () => {
  const afterSeq = await activate(c.db, 'summary')
  await c.tick(267)
  const seq = (await c.pool.query('select min(final_seq) as seq from innings_summaries')).rows[0]
    .seq
  const broken = syntheticWorker(0, 'invalid')
  const config = { ...settings, afterSeq }
  for (let i = 0; i < 3; i++) {
    expect(await runSummary(c.db, broken, signal, seq)).toBe(i === 2 ? 'failed' : 'delayed')
    await expire()
  }
  expect(await runSummary(c.db, config, signal)).toBe('ready')
  expect(await runSummary(c.db, config, signal, seq, 2)).toBe('idle')
  expect(await runSummary(c.db, { ...config, afterSeq: seq }, signal, seq, 3)).toBe('idle')
  const restricted = {
    ...config,
    budget: { ...config.budget, history: { ...config.budget.history, tpd: 1 } },
  }
  expect(await runSummary(c.db, restricted, signal, seq, 3)).toBe('limited')
  expect((await c.pool.query('select * from summary_retry')).rowCount).toBe(0)
  const peer = c.connectPool()
  try {
    const [a, b] = await Promise.all([c.worker('A'), c.worker('B')])
    await Promise.all([c.connect(a.origin, 267), c.connect(b.origin, 267)])
    const jobs = await Promise.all([
      claimSummary(c.db, config, seq, true, 3),
      claimSummary(drizzle(peer), config, seq, true, 3),
    ])
    expect(jobs.map((j) => j.kind).sort()).toEqual(['claimed', 'idle'])
    const job = jobs.find((j) => j.kind === 'claimed')!
    expect(await correctedFailures(c.db, 'demo', 0, 2)).toBe(false)
    expect(await finishSummary(c.db, job, signal)).toBe('ready')
    expect(await correctedFailures(c.db, 'demo', 0, 2)).toBe(true)
    expect(await correctedFailures(c.db, 'demo', 0, 3)).toBe(false)
    expect(await runSummary(c.db, config, signal, seq, 3)).toBe('idle')
    await eventually(async () => c.fans.every((f) => f.summaries.length === 1))
    for (const fan of c.fans)
      expect(fan.summaries[0]).toMatchObject({
        gameId: 1,
        innings: 1,
        status: 'ready',
        finalSeq: seq,
      })
    expect(
      (
        await c.pool.query(
          'select attempts,position,status from innings_summaries order by final_seq',
        )
      ).rows,
    ).toEqual([
      { attempts: 4, position: 3, status: 'ready' },
      { attempts: 1, position: 2, status: 'ready' },
    ])
    expect(
      (
        await c.pool.query(
          'select previous_attempts,previous_position,recovery from summary_retry join ai_requests on request_id=id',
        )
      ).rows,
    ).toEqual([{ previous_attempts: 3, previous_position: 1, recovery: true }])
    expect((await c.pool.query('select count(*)::int n from ai_requests')).rows[0].n).toBe(5)
    expect(await activate(c.db, 'summary')).toBe(afterSeq)
    expect((await c.progress()).latest).toBe(267)
  } finally {
    await peer.end()
  }
}, 45000)

it('never reopens a failed retry or an expired operator lease, even with a new counter', async () => {
  const afterSeq = await activate(c.db, 'summary')
  await c.tick(267)
  const config = { ...syntheticWorker(0, 'invalid'), afterSeq }
  const rows = (
    await c.pool.query(
      "update innings_summaries set status='failed',attempts=2,position=innings returning final_seq",
    )
  ).rows
  for (const [i, row] of rows.entries()) {
    const job = await claimSummary(c.db, config, row.final_seq, true, 2)
    if (job.kind !== 'claimed') throw new Error('Expected recovery')
    if (i) await expire()
    expect(await finishSummary(c.db, job, signal)).toBe(i ? 'stale' : 'failed')
    await expire()
    expect(await runSummary(c.db, config, signal, row.final_seq, 3)).toBe('idle')
  }
  expect(
    (
      await c.pool.query(
        "select * from innings_summaries where status='failed' and attempts=3 and position=innings",
      )
    ).rowCount,
  ).toBe(2)
  expect(
    (await c.pool.query('select * from ai_requests where recovery and finished_at is not null'))
      .rowCount,
  ).toBe(2)
}, 40000)

it('refuses a wrong game and refuses explicit history before activation', async () => {
  await c.tick(267)
  const afterSeq = await activate(c.db, 'summary')
  const seq = (await c.pool.query('select min(final_seq) as seq from innings_summaries')).rows[0]
    .seq
  expect(await runSummary(c.db, { ...settings, afterSeq: 0 }, signal, seq)).toBe('idle')
  expect(await runSummary(c.db, { ...settings, afterSeq }, signal)).toBe('idle')
  await c.pool.query('update innings_summaries set game_id=2 where innings=1')
  expect(await runSummary(c.db, settings, signal, seq)).toBe('failed')
  expect((await c.pool.query('select * from ai_requests')).rowCount).toBe(0)
}, 40000)
