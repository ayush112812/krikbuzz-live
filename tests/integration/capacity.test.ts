import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { cluster, type Cluster } from '../realtime/cluster.js'
import { claim, runOne, workerSettings } from '../../server/src/commentary.js'
import { activate, diagnostics, reopen } from '../../server/src/recovery.js'
import { commentaryPage } from '../../server/src/enrichment.js'
import { fake } from '../commentary/fake.js'
import { syntheticWorker } from '../ai/summary.js'
import { runSummary, summarySettings } from '../../server/src/summary-worker.js'
import { moderationCases } from '../ai/cases.js'
import { limits, prepare, reserve, ProviderError } from '../../server/src/inference.js'
import { matchTransaction } from '../../server/src/transaction.js'
import { moderationPrompt } from '../../server/src/groq.js'
import { granite } from '../../server/src/cloudflare.js'

let c: Cluster
const env = { AI_PROFILE: 'continuous' }
const signal = new AbortController().signal
beforeEach(async () => {
  c = await cluster()
})
afterEach(async () => {
  await c.close()
})

it('admits the last two Granite calls of a planned day after settling larger reservations', async () => {
  const ceilings = parseEnv(
    readFileSync(new URL('../../ops/ai-limits.example', import.meta.url), 'utf8'),
  )
  const budget = limits(
    { ...env, ...ceilings, AI_CLOUDFLARE_DAILY_CENTS: '10' },
    granite,
    'cloudflare',
  )
  // Seed complete calls outside the minute window. Rounding up to 75 + 6 is
  // conservative for the opening sample. Charging 788 forever would deny this day.
  const settled = 38016 - 2
  for (let start = 1; start <= settled; start += 4000) {
    await c.pool.query(
      `insert into ai_requests (id,provider,model,feature,reserved,started_at,finished_at,input_tokens,output_tokens,outcome)
       select gen_random_uuid(),'cloudflare',$1,'commentary',788,t,t+interval '1 second',75,6,'ok'
       from (select now()-interval '2 minutes'-i*interval '2.25 seconds' t
             from generate_series($2::int,$3::int) i) s`,
      [granite, start, Math.min(start + 3999, settled)],
    )
  }
  const admit = (cents: number) =>
    matchTransaction(c.db, (tx) =>
      reserve(
        tx,
        {
          id: randomUUID(),
          provider: 'cloudflare',
          model: granite,
          feature: 'commentary',
          reserved: 788,
          send: async () => {
            throw new Error('Ledger only')
          },
        },
        { ...budget, cents },
      ),
    )
  expect(await admit(7)).toBe('spend')
  expect(await admit(budget.cents!)).toBeNull()
  expect(await admit(budget.cents!)).toBeNull()
  const report = await diagnostics(c.db)
  expect(report.usage).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ requests: String(settled), charged_tokens: String(settled * 81) }),
      expect.objectContaining({ unknown_usage: '2', charged_tokens: '1576' }),
    ]),
  )
}, 30000)

it('drains a multi-hour interruption oldest first after live, fencing initial history and capped retries', async () => {
  await c.tick(3)
  const afterSeq = await activate(c.db, 'commentary')
  expect(afterSeq).toBe(3)
  await c.tick(32)
  await c.pool.query("update balls set created_at=now()-interval '4 hours'")
  await c.tick()
  expect(await activate(c.db, 'commentary')).toBe(3)
  const settings = {
    ...workerSettings(fake(), {
      ...env,
      AI_RECOVERY_RPM: '40',
      AI_COMMENTARY_RPM: '50',
      AI_RECOVERY_TPM: '50000',
    }),
    afterSeq,
  }
  const next = () => runOne(c.db, settings, signal, undefined, undefined, true)
  expect((await next()).kind).toBe('idle')
  expect(await runOne(c.db, settings, signal)).toMatchObject({ kind: 'ready', seq: 36 })
  const throttled = {
    ...settings,
    provider: {
      ...fake(),
      prepare: () => ({
        reserved: 800,
        send: async () => {
          throw new ProviderError('rate', 60000)
        },
      }),
    },
  }
  expect(await runOne(c.db, throttled, signal, undefined, undefined, true)).toMatchObject({
    kind: 'pending',
    seq: 4,
  })
  expect(await next()).toMatchObject({ kind: 'limited', denied: 'cooldown' })
  // Move only fixture retry clocks, preserving all delivery identities.
  await c.pool.query(
    'update ai_requests set cooldown=now();update balls set commentary_next_retry_at=now()',
  )
  for (let seq = 4; seq <= 35; seq++) expect(await next()).toMatchObject({ kind: 'ready', seq })
  expect((await next()).kind).toBe('idle')
  expect((await diagnostics(c.db)).queues).toMatchObject([
    { status: 'pending', unresolved: '3', before_activation: '3' },
  ])
  expect(
    (await c.pool.query('select count(distinct seq)::int n from commentary_events')).rows[0].n,
  ).toBe(33)
}, 20000)

it('permits exactly one explicit terminal retry and preserves both event positions', async () => {
  await c.tick()
  const opts = workerSettings(fake(), env)
  await c.pool.query('update balls set commentary_attempts=2')
  expect((await runOne(c.db, workerSettings(fake(0, true), env), signal)).kind).toBe('failed')
  await reopen(c.db, 1)
  await expect(reopen(c.db, 1)).rejects.toThrow()
  await c.pool.query('update balls set commentary_next_retry_at=now()')
  expect((await runOne(c.db, opts, signal)).kind).toBe('ready')
  await expect(reopen(c.db, 1)).rejects.toThrow()
  expect((await c.pool.query('select commentary_attempts n from balls')).rows[0].n).toBe(4)
  expect(
    (await commentaryPage(c.db, 'demo', 0)).map((r) => [r.next, r.event.commentaryStatus]),
  ).toEqual([
    [1, 'failed'],
    [2, 'ready'],
  ])
})
it('restores the original historical innings only after activation', async () => {
  await c.tick(130)
  const afterSeq = await activate(c.db, 'summary')
  await c.tick(130)
  await c.pool.query("update innings_summaries set created_at=now()-interval '5 hours'")
  const settings = { ...summarySettings(syntheticWorker().provider, env), afterSeq }
  expect(await runSummary(c.db, settings, signal)).toBe('ready')
  expect(await runSummary(c.db, settings, signal)).toBe('idle')
  expect(
    (await c.pool.query('select innings,status from innings_summaries order by final_seq')).rows,
  ).toEqual([
    { innings: 1, status: 'pending' },
    { innings: 2, status: 'ready' },
  ])
}, 25000)

it('applies recovery caps, shared cost and precise rolling boundaries independently per provider', async () => {
  await c.tick(3)
  const settings = { ...workerSettings(fake(), { ...env, AI_RECOVERY_RPD: '1' }), afterSeq: 0 }
  await c.pool.query("update balls set created_at=now()-interval '8 hours'")
  expect((await runOne(c.db, settings, signal, undefined, undefined, true)).kind).toBe('ready')
  expect(await claim(c.db, settings, undefined, undefined, true)).toMatchObject({
    kind: 'limited',
    denied: 'rpd',
  })
  const budget = limits({ ...env, AI_RPD: '2', AI_GROQ_DAILY_CENTS: '1' }, 'local')
  const admit = (name: string) =>
    matchTransaction(c.db, (tx) =>
      reserve(tx, prepare({ ...fake(), name }, moderationPrompt('Great ball')), budget),
    )
  await c.pool.query(`insert into ai_requests(id,started_at,model,provider,feature,reserved)
 values(gen_random_uuid(),now()-interval '23 hours 59 minutes','local','groq','commentary',1000),
 (gen_random_uuid(),now()-interval '6 hours','local','groq','ask',1000),
 (gen_random_uuid(),now()-interval '24 hours 1 minute','local','groq','moderation',1000)`)
  expect(await admit('groq')).toBe('rpd')
  expect(await admit('second')).toBeNull()
  await c.pool.query(
    "update ai_requests set started_at=now()-interval '25 hours' where provider='groq' and feature='commentary'",
  )
  expect(await admit('groq')).toBeNull()
  await c.pool.query(
    "update ai_requests set reserved=40000 where provider='groq' and feature='ask'",
  )
  expect(await admit('groq')).toBe('spend')
})
it('meters five simultaneous chats, rejects the sixth and reviews banter while Ask and live generations share capacity', async () => {
  const [a, b] = await Promise.all([
    c.worker('A', { continuous: true }),
    c.worker('B', { continuous: true }),
  ])
  const tokens = await c.players(15)
  await c.tick(2)
  function send(i: number, user: number, text: string, path = 'chat') {
    return fetch((i % 2 ? a : b).origin + '/api/matches/demo/' + path, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + tokens[user], 'content-type': 'application/json' },
      body: JSON.stringify(path === 'ask' ? { question: text } : { text }),
    })
  }
  const work = runOne(c.db, workerSettings(fake(565), env), signal)
  const ask = send(0, 0, 'What is the current score?', 'ask')
  const burst = await Promise.all(
    Array.from({ length: 6 }, (_, i) => send(i, 0, moderationCases[0][0])),
  )
  expect(burst.map((r) => r.status).sort()).toEqual([201, 201, 201, 201, 201, 429])
  expect((await work).kind).toBe('ready')
  expect(await (await ask).json()).toMatchObject({ status: 'answered', answer: expect.any(String) })
  // Fans behind one NAT can each ask. A fan's own window still spans both hubs.
  for (let i = 1; i <= 4; i++)
    expect((await send(i, 0, 'What is the current score?', 'ask')).status).toBe(200)
  expect((await send(1, 0, 'What is the current score?', 'ask')).status).toBe(429)
  expect((await send(0, 1, 'What is the current score?', 'ask')).status).toBe(200)
  for (const [i, [text, label]] of moderationCases.entries()) {
    expect((await send(i, i + 1, text)).status).toBe(label === 'allow' ? 201 : 422)
  }
  expect((await c.pool.query('select count(*) n from chat_messages')).rows[0].n).toBe('10')
  expect(
    (await c.pool.query("select count(*) n from ai_requests where feature='moderation'")).rows[0].n,
  ).toBe('16')
}, 30000)
