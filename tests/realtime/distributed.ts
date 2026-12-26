import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { readBallBatch } from '../../server/src/replay.js'
import { runSimulator } from '../../server/src/simulator.js'
import { databaseTimeout, matchTransaction } from '../../server/src/transaction.js'
import { advanceMatch } from '../../server/src/writer.js'
import { cluster, eventually } from './cluster.js'
import { distribution, prefill, until } from './loopback.js'
import { clientEvidence, compare, type Commit } from './measurement.js'
import { outage } from './outage.js'
import { recovery } from './recovery.js'
import { completeSession } from './session.js'
import { clock, observePool } from './probes.js'
import { predictionLoad, windowKey } from './prediction-load.js'
import { chatLoad } from './chat-load.js'
import { viewers } from './viewers.js'
import { commentaryLoad } from './commentary-load.js'
import { askLoad } from './ask-load.js'
import { summaryLoad } from './summary-load.js'

async function stable(loaded: boolean, browsing: boolean, chat: boolean) {
  const started = clock()
  const c = await cluster()
  c.pool.options.max = 1
  const beats: {
    seq: number
    before: number
    db: number
    due: number
    wall: number
    late: number
  }[] = []
  const stop = new AbortController()
  // Align the first 30 deliveries with the single-hub benchmark and keep all
  // 50 clients live through the rollover for another 20 consecutive deliveries.
  const since = 217
  const count = 50
  const through = since + count
  const commits: Commit[] = []
  let simulator: Promise<void> | undefined
  const attempts: { seq: number; ms: number; result: string }[] = []
  let writerFailures = 0
  let ai: Awaited<ReturnType<typeof commentaryLoad>> | undefined
  let timeouts = 0
  let views: Awaited<ReturnType<typeof viewers>> | undefined
  let load: Awaited<ReturnType<typeof predictionLoad>> | undefined
  try {
    const ask = process.argv.find((a) => a.startsWith('--ask='))?.slice(6)
    assert(ask === undefined || ask === 'normal' || ask === 'slow' || ask === 'failed')
    const options = ask ? ({ chat, ask } as const) : { chat }
    const [a, b, publisher] = await Promise.all([
      c.worker('A', options),
      c.worker('B', options),
      c.worker('publisher', { parked: true }),
    ])
    assert.notEqual(a.pid, b.pid)
    assert.notEqual(a.origin, b.origin)
    const hubs = [a, b]
    const tokens = await c.players(50)
    const warming = clock()
    await prefill(c.db, since)
    const prefilled = clock()
    await c.pool.query('UPDATE matches SET publish_after=latest_seq')
    await publisher.status('start')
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
    for (const hub of hubs) {
      const sent = clock()
      const reply = await hub.status('start')
      assert(reply.clock && reply.clock >= sent && reply.clock <= clock(), 'Worker clock mismatch')
    }
    const writer = observePool(c.pool)
    const origins = hubs.map((h) => h.origin)
    const questions = ask && askLoad(c, origins, ask)
    const conversation = chat ? chatLoad(c, origins, tokens) : undefined
    if (browsing) views = await viewers(origins, tokens, since, chat)
    if (loaded) load = await predictionLoad(c, origins, tokens, views)
    const mode = process.argv.find((a) => a.startsWith('--commentary='))?.split('=')[1]
    if (mode) ai = await commentaryLoad(c, mode)
    const summaryMode = process.argv.find((a) => a.startsWith('--summary='))?.slice(10)
    const recaps = summaryMode ? summaryLoad(c, summaryMode) : undefined
    void recaps?.catch(() => undefined)
    const ready = clock()
    simulator = runSimulator(async () => {
      const startedAt = performance.now()
      const seq = since + commits.length + 1
      try {
        const { result, before, host } = await matchTransaction(c.db, async (tx) => {
          const result = await advanceMatch(tx, 'demo', 'auto')
          return { result, host: clock(), before: performance.now() }
        })
        attempts.push({ seq, result: result.kind, ms: performance.now() - startedAt })
        if (result.kind === 'committed') {
          commits.push({ seq: result.seq, before, ack: performance.now() })
          ai?.offer(result.seq)
          questions?.offer(result.seq)
          beats.push({
            seq: result.seq,
            before: host,
            db: result.at.getTime(),
            due: result.at.getTime() + result.waitMs,
            wall: Date.now(),
            late: result.delayMs,
          })
          if (commits.length === count) stop.abort()
          else conversation?.offer(commits.length)
        } else if (result.kind !== 'waiting') writerFailures++
        return result
      } catch (error) {
        attempts.push({
          seq,
          result: databaseTimeout(error) ? 'timeout' : 'error',
          ms: performance.now() - startedAt,
        })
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
    const writerMetrics = writer.report()
    const ledger = ai
      ? await ai.verify(since, through)
      : await readBallBatch(c.db, 'demo', since, through)
    const times = new Map(commits.map((t) => [t.seq, t]))
    // Preserve delivery evidence even if a secondary workload assertion fails.
    if (summaryMode === 'incident')
      console.log(
        JSON.stringify({
          attempts,
          clients: clientEvidence(c.fans, ledger, times),
          guests: views?.evidence(ledger, times),
          incidentPlayback: compare(c.fans, ledger, times).report,
          persistedMs: distribution(beats.slice(1).map((b, i) => b.db - beats[i]!.db)),
          ackMs: distribution(commits.slice(1).map((t, i) => t.ack - commits[i]!.ack)),
          writerFailures,
          timeouts,
        }),
      )
    assert.deepEqual(
      commits.map((t) => t.seq),
      ledger.map((b) => b.seq),
    )
    const progress = await c.progress()
    await questions?.verify(ledger)
    if (recaps) (await recaps)()
    assert.equal(progress.latest, through)
    const chatReport = await conversation?.verify()
    const browsingReport = await views?.verify(ledger, times)
    if (views)
      await eventually(
        async () => (await a.status()).active === 25 && (await b.status()).active === 25,
      )
    const statuses = await Promise.all(hubs.map((h) => h.status('report')))
    const metrics = statuses.map(({ metrics }) => {
      assert(metrics)
      return metrics
    })
    const traffic = await load?.verify()
    const moderation = statuses.map((s) => s.moderation)
    const chatReadFailures = statuses.reduce((n, s) => n + s.matches.demo!.chat.failures, 0)
    assert.equal(chatReadFailures, 0)
    if (chat) {
      assert.equal(
        moderation.reduce((n, m) => n + m!.started, 0),
        294,
      )
      assert.equal(
        moderation.reduce((n, m) => n + m!.timedOut, 0),
        4,
      )
      assert(moderation.every((m) => m && !m.queued && !m.saturated && !m.active && m.peak <= 6))
    }
    console.log(
      JSON.stringify({
        traffic,
        chatReport,
        chatReadFailures,
        moderation: chat ? moderation : undefined,
        browsingReport,
        writer: writerMetrics,
        hubs: metrics.map(({ trace, ...report }) => ({
          ...report,
          traces: Object.keys(trace).length,
        })),
      }),
    )
    assert.equal(
      metrics.reduce((total, m) => total + m.ordinary.count, 0),
      traffic?.posts ?? 0,
    )
    assert.equal(writerMetrics.ordinary.count + writerMetrics.settlement.count, count)
    // Mark the same ticks in the unloaded control. Delayed submissions start
    // 2,450 ms after a window opens, except for a new game's first over.
    const seen = new Set<string>()
    const bursts = new Set<number>()
    for (const ball of ledger) {
      const window = ball.after?.predictionWindow
      if (!window || window.over === 1) continue
      const key = windowKey(window)
      if (seen.has(key)) continue
      bursts.add(ball.seq + 1)
      seen.add(key)
    }
    console.log(
      JSON.stringify({
        warmupMs: warming - started,
        prefillMs: prefilled - warming,
        startupMs: ready - prefilled,
        beats: beats.map((beat, i) => {
          const previous = beats[i - 1]
          const ball = ledger[i]!
          const { seq, before } = beat
          const commit = commits[i]!
          return {
            seq,
            late: beat.late,
            dbGap: previous && beat.db - previous.db,
            wallGap: previous && beat.wall - previous.wall,
            dueError: previous && beat.db - beat.late - previous.due,
            ackGap: i ? commit.ack - commits[i - 1]!.ack : null,
            closing: ball.overEnded || ball.inningsEnded,
            burst: bursts.has(seq),
            bracket: commit.ack - commit.before,
            hubs: metrics.map((m, j) => {
              const t = m.trace[seq]!
              return {
                pg: t.postgres && t.postgres - before,
                redis: t.redis && t.redis - before,
                watermark: t.watermark,
                batch: t.batch,
                sent: t.dispatched && t.dispatched - before,
                upper: distribution(groups[j]!.map((f) => f.receipts[i]!.at - commit.before)),
              }
            }),
          }
        }),
      }),
    )
    const worker = await publisher.status()
    await Promise.all(c.fans.map((f) => f.disconnect()))
    const complete = c.fans.filter((f) => completeSession(f, since, through)).length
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
        persistedMs: distribution(beats.slice(1).map((b, i) => b.db - beats[i]!.db)),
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
    assert.equal(postgresTimeouts, 0)
    assert(
      beats.every(
        (beat, i) =>
          Date.parse(ledger[i]!.createdAt) === beat.db &&
          (i === 0 || beat.db - beat.late === beats[i - 1]!.due),
      ),
    )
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
    assert(beats.every((b, i) => (i ? b.db - beats[i - 1]!.db <= 3000 : b.late <= 500)))
    assert(intervals.every((t) => t > 0 && t <= 3000))
  } finally {
    views?.stop()
    load?.stop()
    stop.abort()
    await simulator
    await ai?.close()
    await c.close()
  }
}

try {
  const chat = process.argv.includes('--chat')
  const browsing = chat || process.argv.includes('--viewers')
  const loaded = process.argv.includes('--predictions') || browsing
  await stable(loaded, browsing, chat)
  if (!loaded && !process.argv.includes('--stable')) {
    await recovery()
    await outage()
  }
} catch (error) {
  console.error(
    error instanceof assert.AssertionError ? error.message : 'Distributed verification failed',
  )
  process.exitCode = 1
}
