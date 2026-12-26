import { afterEach, beforeEach, expect, it } from 'vitest'
import { drizzle } from 'drizzle-orm/node-postgres'
import { setTimeout as delay } from 'node:timers/promises'
import { claim, complete, runOne, runWorker, workerSettings } from '../../server/src/commentary.js'
import { commentaryPrompt } from '../../server/src/commentary-prompt.js'
import { cloudflare } from '../../server/src/cloudflare.js'
import { readBallBatch } from '../../server/src/replay.js'
import { invoke, ProviderError, type Provider } from '../../server/src/inference.js'
import { recentBalls } from '../../server/src/cache.js'
import { redisLink } from '../../server/src/redis.js'
import { fixture } from '../fixture.js'
import { fake, sample, simulated } from '../commentary/fake.js'
import { cluster, eventually, received, type Cluster } from '../realtime/cluster.js'
import { hold } from '../moderation/fixture.js'
import { readLeaderboard, submitPrediction } from '../../server/src/predictions.js'

let c: Cluster
const opts = simulated()
const signal = new AbortController().signal
beforeEach(async () => {
  c = await cluster()
})
afterEach(async () => {
  await c.close()
})
async function take(at: Date) {
  const job = await claim(c.db, opts, undefined, at)
  if (job.kind !== 'claimed') throw new Error('Expected claim')
  return job
}
const at = (offset = 0) => new Date(Date.now() + 10000 + offset)
it('preserves the selected UTF-8 text when the next ball beats Granite and a fan rejoins', async () => {
  const line = 'A single off Khan \u2014 Das takes strike.'
  const hub = await c.worker('A')
  const [live] = await c.connect(hub.origin, 0)
  await c.tick()
  await received(c.fans, 1)
  const provider = cloudflare('a'.repeat(32), 'fixture', async (_, init) => {
    const request = JSON.parse(String(init?.body))
    expect(JSON.parse(request.messages[1].content).C).toBe(line)
    // Hold the reply until the next delivery has reached this socket.
    await c.tick()
    await received(c.fans, 2)
    return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: '{"pick":"C"}' } }],
      usage: { prompt_tokens: 80, completion_tokens: 6 },
    })
  })
  const settings = workerSettings(provider, { COMMENTARY_MAX_TOKENS: '16' })
  expect(await runOne(c.db, settings, signal)).toMatchObject({ kind: 'ready', seq: 1 })
  const saved = await c.pool.query(
    "select convert_to(commentary,'UTF8') as bytes from balls where match_id='demo' and seq=1",
  )
  expect(saved.rows[0].bytes).toEqual(Buffer.from(line))
  await eventually(async () => live!.commentary.length === 1)
  expect(live!.commentary).toMatchObject([{ matchId: 'demo', seq: 1, commentary: line }])
  expect(live!.cursor).toBe(2)
  await live!.disconnect()
  const history = await fetch(hub.origin + '/api/matches/demo/balls?since=0')
  const { balls } = await history.json()
  expect(balls).toMatchObject([
    { seq: 1, commentary: line },
    { seq: 2, commentary: null },
  ])
  const [rejoined] = await c.connect(hub.origin, 0, 1, 2)
  expect(rejoined!.receipts.map((r) => r.ball)).toEqual(balls)
}, 20000)

it('fences crashed owners across pools and publishes one terminal result for one delivery', async () => {
  await c.tick()
  const pool = c.connectPool()
  try {
    const now = at()
    const jobs = await Promise.all([
      claim(c.db, opts, undefined, now),
      claim(drizzle(pool), opts, undefined, now),
    ])
    expect(jobs.filter((j) => j.kind === 'idle')).toHaveLength(1)
    const first = jobs.find((j) => j.kind === 'claimed')!
    const second = await take(at(31000))
    expect(second.attempt).toBe(2)
    expect(second.call.id).not.toBe(first.call.id)
    const response = await invoke(first.call, signal, first.validate)
    expect(await complete(c.db, first, response, at(32000))).toBeUndefined()
    expect(await complete(c.db, second, response, at(33000))).toMatchObject({
      seq: 1,
      commentaryStatus: 'ready',
    })
    expect((await claim(c.db, opts)).kind).toBe('idle')
    expect((await pool.query('select * from commentary_events')).rowCount).toBe(1)
    const row = (await pool.query('select * from balls')).rows[0]
    expect(row).toMatchObject({
      commentary_attempts: 2,
      commentary_model: 'local',
      input_tokens: 101,
      output_tokens: 19,
      commentary_claim_id: null,
    })
  } finally {
    await pool.end()
  }
})
it('rejects even an uncontested late completion and reaps a crash on the last attempt', async () => {
  await c.tick()
  const job = await take(at())
  expect(
    await complete(c.db, job, await invoke(job.call, signal, job.validate), at(31000)),
  ).toBeUndefined()
  await take(at(32000))
  await take(at(64000))
  expect(await claim(c.db, opts, undefined, at(96000))).toMatchObject({
    kind: 'expired',
    ball: { commentaryStatus: 'failed', commentary: null },
  })
  expect((await claim(c.db, opts)).kind).toBe('idle')
})
it('never spends attempts on budget denials and cannot automatically drain historical rows', async () => {
  await c.tick(25)
  expect(await claim(c.db, workerSettings(fake(), { AI_TPM: '2' }))).toEqual({
    kind: 'limited',
    denied: 'tpm',
  })
  expect(
    (await c.pool.query('select sum(commentary_attempts)::int as n from balls')).rows[0].n,
  ).toBe(0)
  await c.pool.query(
    "update balls set commentary_next_retry_at=now()+interval '2 days' where seq>1",
  )
  expect((await claim(c.db, opts)).kind).toBe('idle')
  expect(await runOne(c.db, opts, signal, undefined, 1)).toMatchObject({ kind: 'ready', seq: 1 })
  await c.pool.query('update balls set commentary_next_retry_at=now() where seq=25')
  expect((await claim(c.db, opts, undefined, at(600000))).kind).toBe('idle')
  expect((await c.pool.query('select count(*)::int as n from ai_requests')).rows[0].n).toBe(1)
})
it('keeps failed, malformed and timed out calls on a bounded schedule and emits only the terminal failure', async () => {
  await c.tick()
  const invalid: Provider = {
    ...fake(),
    prepare: () => ({
      reserved: 1000,
      send: async () => ({ value: { commentary: 'Invented century.' } }),
    }),
  }
  const slow = { ...simulated(fake(2000)), timeoutMs: 30 }
  for (const [i, settings] of [simulated(invalid), slow, simulated(fake(0, true))].entries()) {
    if (i) await c.pool.query('update balls set commentary_next_retry_at=now()')
    const result = await runOne(c.db, settings, signal)
    expect(result).toMatchObject({ kind: i === 2 ? 'failed' : 'pending', attempt: i + 1 })
    expect((await claim(c.db, opts)).kind).toBe('idle')
    expect((await c.pool.query('select * from commentary_events')).rowCount).toBe(i === 2 ? 1 : 0)
  }
  expect(
    (await c.pool.query('select outcome from ai_requests order by started_at')).rows.map(
      (r) => r.outcome,
    ),
  ).toEqual(['invalid', 'timeout', 'server'])
  expect((await readBallBatch(c.db, 'demo', 0, 1))[0]?.commentary).toBeNull()
})
it('respects a provider cooldown without retrying subsequent balls', async () => {
  await c.tick(2)
  const throttled: Provider = {
    ...fake(),
    prepare: () => ({
      reserved: 1000,
      send: async () => {
        throw new ProviderError('rate', 120000)
      },
    }),
  }
  expect(await runOne(c.db, simulated(throttled), signal)).toMatchObject({
    seq: 2,
    kind: 'pending',
  })
  expect(await runOne(c.db, opts, signal)).toEqual({ kind: 'limited', denied: 'cooldown' })
  // Compare stored deadlines. A slow round trip to observe the denial must
  // neither shorten nor consume part of the interval under test.
  const result = await c.pool.query(
    `select cooldown > finished_at + interval '119 seconds'
       and commentary_next_retry_at >= finished_at + interval '120 seconds'
       and commentary_next_retry_at >= cooldown as deferred
     from balls cross join ai_requests where seq=2 and outcome='rate'`,
  )
  expect(result.rowCount).toBe(1)
  expect(result.rows[0].deferred).toBe(true)
})
it('releases the only connection before the request and cancels cleanly on shutdown', async () => {
  await c.tick()
  c.pool.options.max = 1
  const stop = new AbortController()
  const started = hold()
  const provider: Provider = {
    ...fake(),
    prepare: () => ({
      reserved: 1000,
      async send(s) {
        started.resolve()
        await delay(10000, undefined, { signal: s })
        return { value: null }
      },
    }),
  }
  const worker = runWorker(c.db, simulated(provider), stop.signal)
  try {
    await started.promise
    expect(c.pool.idleCount).toBe(1)
    await c.tick(3)
  } finally {
    stop.abort()
    await worker
  }
  expect((await c.pool.query('select outcome from ai_requests')).rows[0].outcome).toBe('cancelled')
  expect(await runOne(c.db, opts, signal)).toMatchObject({ seq: 4, kind: 'ready' })
})
it('grounds delayed commentary in the delivering innings, including a full game and restart', async () => {
  await c.tick(252)
  const ledger = await readBallBatch(c.db, 'demo', 0, 252)
  for (const ball of ledger) {
    const { prompt, validate } = commentaryPrompt(ball)
    const text = validate(sample(prompt))
    expect(JSON.parse(prompt.data).score).toEqual([ball.score.runs, ball.score.wickets])
    if (ball.gameEnded) expect(text).toContain('Coast win')
    else if (ball.inningsEnded) expect(text).toContain('159 to win')
    else if (ball.innings === 2 && !ball.isWicket)
      expect(prompt.data).toContain(
        ball.score.runsNeeded + ' needed off ' + ball.score.ballsRemaining,
      )
  }
  for (const seq of [126, 250, 251]) {
    await runOne(c.db, opts, signal, undefined, seq)
    const [updated] = await readBallBatch(c.db, 'demo', seq - 1, seq)
    expect(updated).toEqual({
      ...ledger[seq - 1],
      commentary: sample(commentaryPrompt(ledger[seq - 1]!).prompt).commentary,
      commentaryStatus: 'ready',
    })
  }
}, 60000)
it('charges two API processes and a commentary worker together and preserves a settled pick', async () => {
  const [a, b] = await Promise.all([
    c.worker('A', { metered: true }),
    c.worker('B', { metered: true }),
  ])
  const tokens = await c.players(2)
  const user = (await c.pool.query('select id from users limit 1')).rows[0].id
  await submitPrediction(c.db, 'demo', user, { innings: 1, over: 1, bucket: '0-5' })
  await c.tick(6)
  const before = await readLeaderboard(c.db, 'demo', user)
  const picks = await c.pool.query('select * from predictions')
  expect(picks.rows).toMatchObject([{ points: 10 }])
  const results = await Promise.all(
    [a, b].map(
      async (hub, i) =>
        (
          await fetch(hub.origin + '/api/matches/demo/chat', {
            method: 'POST',
            headers: { authorization: 'Bearer ' + tokens[i], 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'Great over!' }),
          })
        ).status,
    ),
  )
  expect(results.sort()).toEqual([201, 503])
  const settings = workerSettings(fake(), { AI_RPD: '4' })
  for (const seq of [1, 2])
    expect(await runOne(c.db, settings, signal, undefined, seq)).toMatchObject({
      kind: 'ready',
      seq,
    })
  expect(await runOne(c.db, settings, signal, undefined, 3)).toEqual({
    kind: 'limited',
    denied: 'rpd',
  })
  expect((await c.pool.query('select * from ai_requests')).rowCount).toBe(3)
  expect((await c.pool.query('select * from predictions')).rows).toEqual(picks.rows)
  expect(await readLeaderboard(c.db, 'demo', user)).toEqual(before)
}, 30000)
it('fans out reversed completions to both hubs, repairs cache and replays without touching the board', async () => {
  const link = redisLink(fixture.redisUrl)
  try {
    const [a, b] = await Promise.all([c.worker('A'), c.worker('B'), c.worker('publisher')])
    await link.start()
    const cache = recentBalls(link, c.schema)
    await c.connect(a.origin, 0)
    await c.connect(b.origin, 0)
    await c.tick(3)
    await received(c.fans, 3)
    await c.drained(3)
    const before = await readLeaderboard(c.db, 'demo')
    const initial = await readBallBatch(c.db, 'demo', 0, 3)
    const jobs = await Promise.all([claim(c.db, opts, 1), claim(c.db, opts, 2)])
    for (const job of jobs.reverse()) {
      if (job.kind !== 'claimed') throw new Error('Expected job')
      const ball = await complete(c.db, job, await invoke(job.call, signal, job.validate))
      expect(await cache.read(c.db, 'demo', 0, 3)).toBeUndefined()
      await cache.enrich(ball!)
      await cache.write(initial[job.seq - 1]!)
    }
    await eventually(async () => c.fans.every((f) => f.commentary.length === 2))
    const final = await readBallBatch(c.db, 'demo', 0, 3)
    expect(await cache.read(c.db, 'demo', 0, 3)).toEqual(final)
    for (const fan of c.fans) {
      expect(fan.receipts.map((r) => r.ball)).toEqual(initial)
      expect(fan.commentary.map((e) => e.seq)).toEqual([2, 1])
      expect(fan.cursor).toBe(3)
      expect(fan.boards).toHaveLength(0)
      expect(fan.errors).toBe(0)
    }
    expect(await readLeaderboard(c.db, 'demo')).toEqual(before)
    expect((await c.pool.query('select * from predictions')).rowCount).toBe(0)
    for (const origin of [a.origin, b.origin]) {
      const api = origin + '/api/matches/demo/'
      expect(await (await fetch(api + 'balls?since=0')).json()).toEqual({ balls: final })
      const updates = await (await fetch(api + 'commentary?seqs=1,2,3')).json()
      expect(updates).toHaveLength(2)
      expect(JSON.stringify(updates)).not.toMatch(/model|token|claim|reasoning/i)
      expect((await fetch(api + 'commentary?seqs=0')).status).toBe(400)
      const [fan] = await c.connect(origin, 0, 1, 3)
      expect(fan!.receipts.map((r) => r.ball)).toEqual(final)
    }
  } finally {
    await link.close()
  }
}, 40000)
