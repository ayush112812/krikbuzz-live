import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { readBallBatch } from '../../server/src/replay.js'
import { runSimulator } from '../../server/src/simulator.js'
import { databaseTimeout, matchTransaction } from '../../server/src/transaction.js'
import { advanceMatch } from '../../server/src/writer.js'
import { cluster, eventually } from './cluster.js'
import { distribution, prefill, until } from './loopback.js'
import { compare, type Commit } from './measurement.js'
import { outage } from './outage.js'
import { recovery } from './recovery.js'
import { completeSession } from './session.js'
import { observePool, predictionLoad } from './prediction-load.js'

async function stable(measure: boolean) {
  const c = await cluster()
  const stop = new AbortController()
  // Align the first 30 deliveries with the single-hub benchmark and keep all
  // 50 clients live through the rollover for another 20 consecutive deliveries.
  const since = 217
  const count = 50
  const through = since + count
  const commits: Commit[] = []
  let simulator: Promise<void> | undefined
  let writerFailures = 0
  let timeouts = 0
  let load: Awaited<ReturnType<typeof predictionLoad>> | undefined
  try {
    await prefill(c.db, since)
    await c.pool.query('UPDATE matches SET publish_after=latest_seq')
    const [a, b, publisher] = await Promise.all([
      c.worker('A', { measure }),
      c.worker('B', { measure }),
      c.worker('publisher'),
    ])
    assert.notEqual(a.pid, b.pid)
    assert.notEqual(a.origin, b.origin)
    const hubs = [a, b]
    const groups = await Promise.all(hubs.map((h) => c.connect(h.origin, since, 25)))
    await eventually(async () => (await publisher.status()).ready)
    for (const h of hubs) {
      const status = await h.status()
      assert(status.subscriber?.ready && status.commands?.ready && status.active === 25)
    }
    console.log(
      JSON.stringify({
        hubs: hubs.map((h) => ({ instance: h.role, pid: h.pid, origin: h.origin })),
        publisher: publisher.pid,
        writer: process.pid,
      }),
    )
    const writer = measure ? observePool(c.pool) : undefined
    if (measure)
      load = await predictionLoad(
        c,
        hubs.map((h) => h.origin),
      )
    simulator = runSimulator(async () => {
      try {
        const { result, before } = await matchTransaction(c.db, async (tx) => {
          const result = await advanceMatch(tx, 'demo', 'auto')
          return { result, before: performance.now() }
        })
        if (result.kind === 'committed') {
          commits.push({ seq: result.seq, before, ack: performance.now() })
          if (commits.length === count) stop.abort()
        } else if (result.kind !== 'waiting') writerFailures++
        return result
      } catch (error) {
        if (databaseTimeout(error)) timeouts++
        writerFailures++
        throw error
      }
    }, stop.signal)
    await until(
      () => commits.length === count,
      150000,
      'Stable run did not reach the final delivery',
    )
    await delay(1500)
    const ledger = await readBallBatch(c.db, 'demo', since, through)
    assert.deepEqual(
      commits.map((t) => t.seq),
      ledger.map((b) => b.seq),
    )
    const progress = await c.progress()
    assert.equal(progress.latest, through)
    const statuses = await Promise.all(hubs.map((h) => h.status()))
    if (load && writer) {
      const metrics = statuses.map(
        (s) => (s as typeof s & { metrics: ReturnType<typeof writer> }).metrics,
      )
      const traffic = await load.verify()
      console.log(JSON.stringify({ traffic, writer: writer(), hubs: metrics }))
      assert.equal(
        metrics.reduce((total, m) => total + m.ordinary.count, 0),
        traffic.posts,
      )
      assert.equal(writer().ordinary.count + writer().settlement.count, count)
    }
    const worker = await publisher.status()
    await Promise.all(c.fans.map((f) => f.disconnect()))
    const complete = c.fans.filter((f) => completeSession(f, since, through)).length
    const times = new Map(commits.map((t) => [t.seq, t]))
    const all = compare(c.fans, ledger, times)
    const parts = groups.map((group) => compare(group, ledger, times))
    const intervals = commits.slice(1).map((t, i) => t.ack - commits[i]!.ack)
    const unexpectedCloses = c.fans.reduce((n, f) => n + f.unexpectedCloses, 0)
    const errors = c.fans.reduce((n, f) => n + f.errors, 0)
    const redisErrors = statuses.reduce(
      (n, s) => n + s.subscriber!.errors + s.commands!.errors,
      worker.errors,
    )
    const readFailures = statuses.reduce((n, s) => n + s.matches.demo!.readFailures, 0)
    const postgresTimeouts = statuses.reduce(
      (n, s) => n + s.matches.demo!.timeouts,
      timeouts + worker.timeouts,
    )
    const recoveries = statuses.map((s) => s.matches.demo!.recovered)
    console.log(
      JSON.stringify({
        range: [since + 1, through],
        firstThirty: compare(c.fans, ledger.slice(0, 30), times).report,
        complete,
        live: all.report,
        instances: parts.map((part, i) => ({
          hub: hubs[i]!.role,
          connected: statuses[i]!.active,
          hints: statuses[i]!.redisHints,
          ...part.report,
        })),
        intervalMs: distribution(intervals),
        commitBracketMs: distribution(commits.map((t) => t.ack - t.before)),
        errors,
        unexpectedCloses,
        redisErrors,
        postgresTimeouts,
        writerFailures,
        readFailures,
        publisherFailures: worker.failures,
        progress,
        recoveries,
      }),
    )
    assert.equal(complete, 50)
    assert(all.passed && parts.every((part) => part.passed))
    assert.equal(
      errors + unexpectedCloses + writerFailures + readFailures + redisErrors + worker.failures,
      0,
    )
    assert.equal(progress.backlog, 0)
    assert.equal(progress.published, through)
    assert(
      statuses.every(
        (s) => s.active === 25 && s.redisHints === count && s.matches.demo?.dispatched === through,
      ),
    )
    assert(intervals.every((t) => t > 0 && t <= 3000))
  } finally {
    load?.stop()
    stop.abort()
    await simulator
    await c.close()
  }
}

try {
  const measure = process.argv.includes('--predictions')
  await stable(measure)
  if (!measure) {
    await recovery()
    await outage()
  }
} catch (error) {
  console.error(
    error instanceof assert.AssertionError ? error.message : 'Distributed verification failed',
  )
  process.exitCode = 1
}
