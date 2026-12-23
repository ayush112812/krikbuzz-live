import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { ballsResponse, type PublicBall } from '@krikbuzz/shared'
import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { playDelivery, startGame } from '../../server/src/cricket/game.js'
import { generateDelivery, seedGenerator } from '../../server/src/cricket/generator.js'
import { runSimulator } from '../../server/src/simulator.js'
import { advanceMatch, intervalMs } from '../../server/src/writer.js'
import { Fan } from './fan.js'
import { withLoopbackApi } from './loopback.js'

const stable = 30
const interruptionMs = 15000
const missed = interruptionMs / intervalMs
const total = stable + missed + 2

type Commit = { seq: number; before: number; ack: number }

async function until(test: () => boolean, timeout: number, reason: string) {
  const deadline = performance.now() + timeout
  while (!test()) {
    assert(performance.now() < deadline, reason)
    await delay(10)
  }
}

// Locate a real rollover inside the interruption. Only prefill bypasses the fixture's wait.
async function prepare(db: NodePgDatabase) {
  let game = startGame()
  let rng = seedGenerator(1)
  let length = 0
  while (!game.result) {
    const next = generateDelivery(game.current, rng)
    game = playDelivery(game, game.current.innings, next.outcome).state
    rng = next.state
    length++
  }
  const since = length - stable - Math.floor(missed / 2)
  assert(since > 0)
  for (let seq = 1; seq <= since; seq++) {
    await db.execute(sql`UPDATE matches SET next_due_at = clock_timestamp() WHERE id = 'demo'`)
    const result = await advanceMatch(db, 'demo', 'auto')
    assert.equal(result.kind, 'committed')
    assert.equal(result.seq, seq)
  }
  return since
}

function distribution(values: number[]) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  const p = (fraction: number) => sorted[Math.ceil(n * fraction) - 1]!
  return {
    min: sorted[0],
    median: (p(0.5) + sorted[Math.floor(n / 2)]!) / 2,
    p95: p(0.95),
    p99: p(0.99),
    max: sorted.at(-1),
    negative: sorted.filter((x) => x < 0).length,
  }
}

function compare(fans: Fan[], expected: PublicBall[], times: Map<number, Commit>, replay = false) {
  const ledger = new Map(expected.map((ball) => [ball.seq, ball]))
  const upper: number[] = []
  const lower: number[] = []
  let actual = 0
  let missing = 0
  let duplicates = 0
  let outOfOrder = 0
  let invalid = 0
  for (const fan of fans) {
    const seen = new Set<number>()
    let highest = 0
    for (const receipt of fan.receipts) {
      const { ball, at } = receipt
      const reference = ledger.get(ball.seq)
      if (!reference) continue
      if (receipt.replay !== replay) {
        invalid++
        continue
      }
      actual++
      if (seen.has(ball.seq)) duplicates++
      if (ball.seq < highest) outOfOrder++
      highest = Math.max(highest, ball.seq)
      seen.add(ball.seq)
      if (!isDeepStrictEqual(ball, reference)) invalid++
      if (!replay) {
        const { before, ack } = times.get(ball.seq)!
        upper.push(at - before)
        lower.push(at - ack)
      }
    }
    missing += ledger.size - seen.size
  }
  const atLeastOneSecond = upper.filter((ms) => ms >= 1000).length
  const report = {
    clients: fans.length,
    deliveries: ledger.size,
    expected: fans.length * ledger.size,
    actual,
    missing,
    duplicates,
    outOfOrder,
    invalid,
    ...(!replay && {
      upperMs: distribution(upper),
      fromAckMs: distribution(lower),
      atLeastOneSecond,
    }),
  }
  const passed =
    !missing &&
    !duplicates &&
    !outOfOrder &&
    !invalid &&
    !atLeastOneSecond &&
    upper.every((ms) => Number.isFinite(ms) && ms >= 0)
  return { report, passed }
}

async function measure(origin: string, db: NodePgDatabase) {
  const since = await prepare(db)
  const fans = Array.from({ length: 50 }, () => new Fan(since))
  const returning = fans.slice(0, 10)
  const commits: Commit[] = []
  const stop = new AbortController()
  let simulator: Promise<void> | undefined
  try {
    for (const fan of fans) fan.connect(origin)
    await until(
      () => fans.every((f) => f.ready?.through === since && f.socket),
      8000,
      'Initial subscriptions failed',
    )
    console.log('50 subscriptions ready at', since)
    simulator = runSimulator(async () => {
      // advanceMatch uses a savepoint here. The outer COMMIT lies between the two
      // observations on the same monotonic clock used in every message callback.
      const { result, before } = await db.transaction(async (tx) => {
        const result = await advanceMatch(tx, 'demo', 'auto')
        return { result, before: performance.now() }
      })
      if (result.kind === 'committed') {
        commits.push({ seq: result.seq, before, ack: performance.now() })
        if (commits.length === total) stop.abort()
      }
      return result
    }, stop.signal)
    await until(() => commits.length >= stable, 100000, 'Stable window timed out')
    // Allow the full delivery budget, then interrupt halfway between ticks.
    // A late replay cannot repair a missing receipt in the live measurements.
    await delay(intervalMs / 2)
    await Promise.all(returning.map((fan) => fan.disconnect()))
    const offline = performance.now()
    await delay(interruptionMs)
    while (performance.now() - offline < interruptionMs) await delay(1)
    const offlineMs = performance.now() - offline
    for (const fan of returning) fan.connect(origin)
    await until(() => commits.length === total, 12000, 'Recovery window timed out')
    await delay(1500)
    await Promise.all(fans.map((fan) => fan.disconnect()))

    const response = await fetch(origin + '/api/matches/demo/balls?since=' + since, {
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    })
    assert.equal(response.status, 200)
    const { balls } = ballsResponse.parse(await response.json())
    assert.deepEqual(
      balls.map((b) => b.seq),
      Array.from({ length: total }, (_, i) => since + i + 1),
    )
    assert.deepEqual(
      commits.map((c) => c.seq),
      balls.map((b) => b.seq),
    )
    const times = new Map(commits.map((c) => [c.seq, c]))
    const lost = balls.slice(stable, stable + missed)
    assert.notEqual(lost[0]!.gameId, lost.at(-1)!.gameId)
    const live = compare(fans, balls.slice(0, stable), times)
    const continuous = compare(fans.slice(10), balls.slice(stable), times)
    const replay = compare(returning, lost, times, true)
    const resumed = compare(returning, balls.slice(stable + missed), times)
    const recovered = returning.filter(
      (fan) =>
        fan.ready?.through === since + stable + missed &&
        fan.cursor === since + total &&
        !fan.errors &&
        !fan.unexpectedCloses,
    )
    const unexpectedCloses = fans.reduce((sum, fan) => sum + fan.unexpectedCloses, 0)
    const errors = fans.reduce(
      (sum, fan) => sum + fan.errors + fan.receipts.filter((r) => !times.has(r.ball.seq)).length,
      0,
    )
    const intervals = commits.slice(1).map((c, i) => c.ack - commits[i]!.ack)
    console.log(
      JSON.stringify({
        live: live.report,
        continuous: continuous.report,
        replay: replay.report,
        resumed: resumed.report,
        offlineMs,
        rollover: lost.find((b) => b.gameEnded)?.seq,
        reconnects: recovered.length,
        catchUpMs: distribution(recovered.map((fan) => fan.ready!.duration)),
        unexpectedCloses,
        errors,
        commitBracketMs: distribution(commits.map((c) => c.ack - c.before)),
        maxIntervalMs: Math.max(...intervals),
      }),
    )
    assert.equal(errors + unexpectedCloses, 0)
    assert.equal(recovered.length, returning.length)
    assert(
      intervals.every((ms) => ms > 0 && ms <= 3000),
      'Delivery cadence outside target',
    )
    assert(
      [live, continuous, replay, resumed].every((phase) => phase.passed),
      'Fan-out check failed',
    )
  } finally {
    stop.abort()
    await simulator
    for (const fan of fans) fan.socket?.terminate()
  }
}

withLoopbackApi(measure).catch((error: unknown) => {
  console.error(
    error instanceof assert.AssertionError ? error.message : 'Local fan-out check failed',
  )
  process.exitCode = 1
})
