import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { drizzle } from 'drizzle-orm/node-postgres'
import { runSimulator } from '../../server/src/simulator.js'
import { advanceMatch } from '../../server/src/writer.js'
import { readBallBatch } from '../../server/src/replay.js'
import { runOne, workerSettings } from '../../server/src/commentary.js'
import { runSummary, summarySettings } from '../../server/src/summary-worker.js'
import { syntheticWorker } from '../ai/summary.js'
import { fake } from '../commentary/fake.js'
import { cluster, eventually, received } from './cluster.js'
import { distribution, prefill } from './loopback.js'
import { compare, type Commit } from './measurement.js'
import { clock, observePool } from './probes.js'
import { windowKey } from './prediction-load.js'

// Use the same machine clock for hub dispatch and pre-COMMIT. PostgreSQL
// timestamps are only subtracted from timestamps from the same database.
const count = 362
const c = await cluster()
const pool = c.connectPool()
const db = drizzle(pool)
const stop = new AbortController()
const timer = setTimeout(() => stop.abort(), 960000)
const tasks: Promise<void>[] = []
const errors: string[] = []
const stress = { AI_PROFILE: 'continuous' }
const ai = workerSettings(fake(565), stress)
const recaps = summarySettings(syntheticWorker(752).provider, stress)
const commits: Commit[] = []
const marks: number[] = []
const lateness: number[] = []
const windows = new Set<string>()
let failures = 0
function track(p: Promise<unknown>, task: string) {
  tasks.push(
    p.then(
      () => {},
      () => {
        errors.push(task)
      },
    ),
  )
}
try {
  const hubs = await Promise.all([
    c.worker('A', { continuous: true }),
    c.worker('B', { continuous: true }),
  ])
  const tokens = await c.players(8)
  const since = 10
  const publisher = await c.worker('publisher', { parked: true })
  await prefill(c.db, since)
  await c.pool.query('update matches set publish_after=latest_seq')
  await publisher.status('start')
  await eventually(async () => (await publisher.status()).ready)
  await Promise.all(hubs.map((h) => c.connect(h.origin, since, 25)))
  for (const h of hubs) await h.status('start')
  const probe = observePool(c.pool)
  async function post(path: string, body: unknown, user: number, expected = 201) {
    const r = await fetch(hubs[user % 2]!.origin + '/api/matches/demo/' + path, {
      method: 'POST',
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
      headers: { authorization: 'Bearer ' + tokens[user]!, 'content-type': 'application/json' },
    })
    assert.equal(r.status, expected)
    const result = await r.json()
    if (path === 'ask') assert(typeof result.answer === 'string' && result.status === 'answered')
  }
  async function activity(seq: number) {
    await received(c.fans, seq)
    const ball = c.fans[0]!.receipts[seq - since - 1]!.ball
    if (ball.inningsEnded)
      track(
        runSummary(db, recaps, new AbortController().signal, seq).then((r) =>
          assert.equal(r, 'ready'),
        ),
        'summary',
      )
    const next = ball.after?.predictionWindow
    if (next && !windows.has(windowKey(next))) {
      windows.add(windowKey(next))
      for (let i = 0; i < 8; i++)
        track(
          post('predictions', { innings: next.innings, over: next.over, bucket: '6-10' }, i),
          'prediction',
        )
    }
    if (seq % 12 === 0)
      track(post('chat', { text: 'Killer spell in the death overs!' }, (seq / 12) % 8), 'chat')
    if (seq % 24 === 0)
      track(
        sleep(1000).then(() =>
          post('ask', { question: 'What is the current score?' }, (seq / 24) % 8, 200),
        ),
        'ask',
      )
  }
  await runSimulator(
    async () => {
      try {
        const result = await advanceMatch(c.db, 'demo', 'auto')
        if (result.kind === 'committed') {
          const before = result.timing!.commitStart
          const host = clock() - (performance.now() - before)
          const { seq } = result
          marks.push(host)
          commits.push({ seq, before, ack: performance.now() })
          lateness.push(result.delayMs)
          track(
            // Allow the full live delivery SLA before enrichment can change the wire projection.
            sleep(1000)
              .then(() => runOne(db, ai, new AbortController().signal, undefined, seq))
              .then((r) => assert.equal(r.kind, 'ready')),
            'commentary',
          )
          track(activity(seq), 'delivery')
          if (commits.length === count) stop.abort()
        }
        return result
      } catch (e) {
        failures++
        throw e
      }
    },
    stop.signal,
    { trace: true },
  )
  await Promise.all(tasks.slice())
  await Promise.all(tasks)
  await sleep(1800)
  const through = since + count
  const ledger = await readBallBatch(c.db, 'demo', since, through)
  const gaps = ledger
    .slice(1)
    .map((b, i) => Date.parse(b.createdAt) - Date.parse(ledger[i]!.createdAt))
  const acks = commits.slice(1).map((b, i) => b.ack - commits[i]!.ack)
  const events = await Promise.all(hubs.map((h) => h.status('report')))
  const live = compare(
    c.fans,
    ledger.map((b) => ({ ...b, commentary: null, commentaryStatus: 'pending' as const })),
    new Map(commits.map((b) => [b.seq, b])),
  )
  const traffic = (
    await pool.query(
      'select feature,outcome,count(*)::int n from ai_requests group by feature,outcome',
    )
  ).rows
  const picks = (await pool.query('select status,count(*)::int n from predictions group by status'))
    .rows
  const { busy, waiting, acquireMs, loopMs } = probe.report()
  const elapsed = commits.at(-1)!.ack - commits[0]!.ack
  console.log(
    JSON.stringify({
      elapsed,
      failures,
      errors,
      traffic,
      picks,
      busy,
      waiting,
      acquireMs,
      loopMs,
      startupLate: lateness[0],
      dispatch: events.map((e) =>
        distribution(ledger.map((b, i) => e.metrics!.trace[b.seq]!.dispatched! - marks[i]!)),
      ),
      innings: ledger.filter((b) => b.inningsEnded).map((b) => b.seq),
      games: ledger.filter((b) => b.gameEnded).map((b) => b.seq),
      live: live.report,
      persisted: distribution(gaps),
      ack: distribution(acks),
    }),
  )
  assert.equal(commits.length, count)
  assert.equal(ledger.length, count)
  assert(elapsed >= 900000)
  assert.equal(failures, 0)
  assert.deepEqual(errors, [])
  assert.equal(
    picks.reduce((n, row) => n + row.n, 0),
    windows.size * 8,
  )
  assert(ledger.some((b) => b.gameEnded) && ledger.some((b) => b.inningsEnded && !b.gameEnded))
  assert(ledger.every((b, i) => b.seq === since + i + 1 && b.commentaryStatus === 'ready'))
  assert(c.fans.every((f) => !f.errors && !f.unexpectedCloses && f.receipts.length === count))
  assert(
    live.passed && gaps.every((n) => n > 0 && n <= 3000) && acks.every((n) => n > 0 && n <= 3000),
  )
} finally {
  clearTimeout(timer)
  stop.abort()
  await pool.end()
  await c.close()
}
