import assert from 'node:assert/strict'
import { readBallBatch } from '../../server/src/replay.js'
import { cluster, join, received } from './cluster.js'
import { distribution } from './loopback.js'
import { compare } from './measurement.js'
import { completeSession, type Interruption } from './session.js'

// Controlled deadlines locate two real score transitions without making
// the normal-cadence benchmark depend on process restart duration.
export async function recovery() {
  const c = await cluster()
  const since = 116
  try {
    await c.tick(since)
    // Treat prefill as existing history at cutover.
    await c.pool.query('update matches set publish_after=latest_seq')
    const [a, b] = await Promise.all([c.worker('A'), c.worker('B'), c.worker('publisher')])
    const steadyA = await c.connect(a.origin, since, 5)
    const steadyB = await c.connect(b.origin, since, 5)
    const moving = await c.connect(a.origin, since, 5)
    const gaps = new Map(c.fans.map((f) => [f, [] as Interruption[]]))
    const durations: number[] = []
    let seq = since
    async function deliver(n: number) {
      await c.tick(n)
      seq += n
      await received(
        c.fans.filter((f) => !!f.socket),
        seq,
      )
      await c.drained(seq)
    }
    async function reconnect(group: typeof moving, origin: string, n: number) {
      const cursor = seq
      assert(group.every((f) => f.cursor === cursor && !f.socket))
      await deliver(n)
      await join(group, origin, seq)
      for (const f of group) {
        durations.push(f.ready!.duration)
        gaps.get(f)!.push({ since: cursor, through: seq })
      }
      await deliver(1)
    }
    await deliver(1)
    await Promise.all(moving.map((f) => f.disconnect()))
    await reconnect(moving, b.origin, 15)
    await deliver(247 - seq)
    await Promise.all(moving.map((f) => f.disconnect()))
    await reconnect(moving, a.origin, 6)
    const affected = [...steadyA, ...moving]
    await Promise.all([...affected.map((f) => f.expectShutdown()), a.stop()])
    await reconnect(affected, b.origin, 3)
    const restarted = await c.worker('A')
    const renewed = await c.connect(restarted.origin, seq, 2)
    const renewedSince = seq
    await deliver(2)
    const ledger = await readBallBatch(c.db, 'demo', since, seq)
    assert(ledger.slice(1, 16).some((ball) => ball.inningsEnded))
    assert(
      ledger.filter((ball) => ball.seq > 247 && ball.seq <= 253).some((ball) => ball.gameEnded),
    )
    const times = new Map(c.commits.map((t) => [t.seq, t]))
    const latency: number[] = []
    let replay = 0,
      expected = 0,
      live = 0
    for (const fan of c.fans) {
      const start = renewed.includes(fan) ? renewedSince : since
      const breaks = gaps.get(fan) ?? []
      assert(completeSession(fan, start, seq, breaks), 'Incomplete recovery trace')
      const page = ledger.filter((ball) => ball.seq > start)
      expected += page.length
      const offline = (n: number) => breaks.some((g) => n > g.since && n <= g.through)
      for (const isReplay of [true, false]) {
        const rows = page.filter((ball) => offline(ball.seq) === isReplay)
        const result = compare([fan], rows, times, isReplay)
        assert(result.passed, 'Invalid live or replay facts')
        if (isReplay) replay += result.report.actual
        else live += result.report.actual
      }
      for (const r of fan.receipts)
        if (!r.replay) latency.push(r.at - times.get(r.ball.seq)!.before)
    }
    const expectedReplay = [...gaps.values()].flat().reduce((n, g) => n + g.through - g.since, 0)
    assert.equal(expectedReplay, replay)
    assert.equal(expected, live + replay)
    const result = {
      through: seq,
      aToB: moving.length,
      bToA: moving.length,
      evacuated: affected.length,
      continuousOnB: steadyB.length,
      freshOnA: renewed.length,
      catchUpMs: distribution(durations),
      expectedReplay,
      replay,
      expected,
      actual: live + replay,
      unexpectedCloses: c.fans.reduce((n, f) => n + f.unexpectedCloses, 0),
      upperMs: distribution(latency),
      atLeastOneSecond: latency.filter((ms) => ms >= 1000).length,
      backlog: (await c.progress()).backlog,
    }
    console.log(JSON.stringify({ recovery: result }))
    return result
  } finally {
    await c.close()
  }
}
