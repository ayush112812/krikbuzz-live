import assert from 'node:assert/strict'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { ballsResponse, matchesResponse } from '@krikbuzz/shared'
import { runSimulator } from '../../server/src/simulator.js'
import { advanceMatch } from '../../server/src/writer.js'
import { Fan } from './fan.js'
import { distribution, prefill, until, withLoopbackApi } from './loopback.js'
import { completeSession } from './session.js'

const since = 230
const deliveries = 31
const breaks = [6, 8, 10]
const resume = 12

withLoopbackApi(async (origin, db) => {
  await prefill(db, since)
  const steady = Array.from({ length: 50 }, () => new Fan(since))
  const returning = breaks.map(() => new Fan(since))
  const fans = [...steady, ...returning]
  const commits: {
    seq: number
    ack: number
    lateness: number
    lockRead: number
    wall: number
    db: number
    due: number
  }[] = []
  const stop = new AbortController()
  const lag = monitorEventLoopDelay({ resolution: 10 })
  let snapshots = 0
  let histories = 0
  let failed = 0
  let timeouts = 0
  const acquisition: number[] = []
  const attempts: number[] = []
  let started = 0
  const acquired = () => acquisition.push(performance.now() - started)

  async function get(path: string) {
    const response = await fetch(origin + '/api/matches' + path, {
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    })
    assert.equal(response.status, 200)
    return response.json()
  }
  async function history(cursor: number) {
    const { balls } = ballsResponse.parse(await get('/demo/balls?since=' + cursor))
    assert(balls.every((b, i) => b.matchId === 'demo' && b.seq === cursor + i + 1))
    return balls
  }

  async function readTraffic() {
    while (!stop.signal.aborted) {
      const minimum = since + commits.length
      const { matches } = matchesResponse.parse(await get(''))
      const match = matches.find((m) => m.id === 'demo')
      assert(match && match.latestSeq >= minimum)
      snapshots++
      if (snapshots % 2 === 0) {
        const balls = await history(match.latestSeq - 24)
        assert(balls.length >= 24)
        histories++
      }
      await delay(1000)
    }
  }

  // Keep network traffic off the simulator's scheduling path.
  async function reconnect() {
    for (const [i, after] of breaks.entries()) {
      await until(
        () => stop.signal.aborted || commits.length >= after,
        25000,
        'Missed disconnect window',
      )
      await delay(500)
      if (stop.signal.aborted) return
      await returning[i]!.disconnect()
    }
    await until(
      () => stop.signal.aborted || commits.length >= resume,
      10000,
      'Missed reconnect window',
    )
    await delay(500)
    if (stop.signal.aborted) return
    for (const fan of returning) fan.connect(origin)
  }

  let simulator: Promise<void> | undefined
  const deadline = setTimeout(() => stop.abort(), 120000)
  try {
    for (const fan of fans) fan.connect(origin)
    await until(
      () => fans.every((f) => f.ready?.through === since && f.socket),
      8000,
      'Subscription timed out',
    )
    db.$client.on('acquire', acquired)
    lag.enable()
    simulator = runSimulator(async () => {
      started = performance.now()
      try {
        const result = await advanceMatch(db, 'demo', 'auto')
        if (result.kind === 'committed') {
          commits.push({
            seq: result.seq,
            ack: performance.now(),
            wall: Date.now(),
            db: result.at.getTime(),
            due: result.at.getTime() + result.waitMs,
            lateness: result.delayMs,
            lockRead: result.lockReadMs!,
          })
          if (commits.length === deliveries) stop.abort()
        } else if (result.kind !== 'waiting') failed++
        return result
      } catch (error) {
        failed++
        const cause = error instanceof Error && error.cause ? error.cause : error
        if (
          cause instanceof Error &&
          (/timeout/i.test(cause.message) ||
            ('code' in cause && ['55P03', '57014'].includes(String(cause.code))))
        )
          timeouts++
        throw error
      } finally {
        attempts.push(performance.now() - started)
      }
    }, stop.signal)
    await Promise.all([simulator, readTraffic(), reconnect()])
    lag.disable()
    assert.equal(commits.length, deliveries)
    await delay(1500)
    await Promise.all(fans.map((f) => f.disconnect()))
    const ledger = await history(since)
    assert.equal(ledger.length, deliveries)
    assert.deepEqual(
      commits.map((c) => c.seq),
      ledger.map((b) => b.seq),
    )
    const end = ledger.at(-1)!.seq
    let missing = 0,
      duplicates = 0,
      outOfOrder = 0,
      unexpectedCloses = 0,
      invalid = 0
    for (const fan of fans) {
      const i = returning.indexOf(fan)
      const gaps = i < 0 ? [] : [{ since: since + breaks[i]!, through: since + resume }]
      if (!completeSession(fan, since, end, gaps)) invalid++
      unexpectedCloses += fan.unexpectedCloses
      const seen = new Set<number>()
      let highest = since
      for (const { ball } of fan.receipts) {
        if (seen.has(ball.seq)) duplicates++
        if (ball.seq < highest) outOfOrder++
        if (!isDeepStrictEqual(ball, ledger[ball.seq - since - 1])) invalid++
        highest = Math.max(highest, ball.seq)
        seen.add(ball.seq)
      }
      missing += ledger.filter((b) => !seen.has(b.seq)).length
    }
    const gaps = commits.slice(1).map((c, i) => c.ack - commits[i]!.ack)
    // Only the first deadline belongs to prefill. Compare subsequent
    // PostgreSQL samples with persisted facts and both clocks on the host.
    const clocks = commits.slice(1).map((c, i) => {
      const previous = commits[i]!
      return {
        seq: c.seq,
        late: c.lateness,
        dbGap: c.db - previous.db,
        wallGap: c.wall - previous.wall,
        ackGap: gaps[i],
        dueError: c.db - c.lateness - previous.due,
      }
    })
    const overThreeSeconds = gaps.filter((ms) => ms > 3000).length
    console.log(
      JSON.stringify({
        deliveries: commits.length,
        intervals: gaps.length,
        intervalMs: distribution(gaps),
        overThreeSeconds,
        steady: steady.length,
        reconnecting: returning.length,
        snapshots,
        histories,
        receipts: fans.reduce((sum, f) => sum + f.receipts.length, 0),
        replay: returning.reduce((sum, f) => sum + f.receipts.filter((r) => r.replay).length, 0),
        missing,
        duplicates,
        outOfOrder,
        invalid,
        unexpectedCloses,
        failed,
        timeouts,
        maxAcquireMs: Math.max(...acquisition),
        maxAttemptMs: Math.max(...attempts),
        maxLockReadMs: Math.max(...commits.map((c) => c.lockRead)),
        maxLatenessMs: Math.max(...commits.map((c) => c.lateness)),
        clocks,
        maxLoopDelayMs: lag.max / 1e6,
      }),
    )
    assert(snapshots > 0 && histories > 0 && acquisition.length === attempts.length)
    assert(commits.every((c, i) => Date.parse(ledger[i]!.createdAt) === c.db))
    assert(clocks.every((c) => c.dueError === 0))
    assert.equal(
      missing + duplicates + outOfOrder + invalid + unexpectedCloses + failed + overThreeSeconds,
      0,
    )
  } finally {
    clearTimeout(deadline)
    stop.abort()
    lag.disable()
    db.$client.off('acquire', acquired)
    await simulator
    for (const fan of fans) fan.socket?.terminate()
  }
}).catch(() => {
  console.error(
    'Mixed traffic check failed. Check the isolated API, delivery traces and intervals.',
  )
  process.exitCode = 1
})
