import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { advanceMatch } from '../../server/src/writer.js'
import { runSimulator } from '../../server/src/simulator.js'
import { cluster } from '../realtime/cluster.js'
import { prefill } from '../realtime/loopback.js'

for (const mode of ['cold', 'prefilled', 'contended', 'interrupted'] as const) {
  const c = await cluster()
  c.pool.options.max = 1
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), 30000)
  try {
    const start = performance.now()
    let previous = 0
    if (mode === 'prefilled') {
      const setup = async () =>
        Promise.all([c.worker('A'), c.worker('B'), c.worker('publisher', { parked: true })])
      const legacy = process.argv.includes('--late-hubs')
      const pair = legacy ? undefined : await setup()
      await prefill(c.db, 217)
      const done = performance.now()
      previous = Number(
        (await c.pool.query('select extract(epoch from last_ball_at)*1000 t from matches')).rows[0]
          .t,
      )
      const [a, b, publisher] = pair ?? (await setup())
      await c.pool.query('update matches set publish_after=latest_seq')
      await publisher.status('start')
      await Promise.all([c.connect(a.origin, 217, 25), c.connect(b.origin, 217, 25)])
      console.info({ mode, legacy, afterPrefill: performance.now() - done })
    }
    const stamps: number[] = []
    const stage = performance.now()
    const first = await advanceMatch(c.db, 'demo', 'auto')
    if (first.kind === 'committed') {
      stamps.push(+first.at)
      if (previous) console.info({ firstStoredGap: +first.at - previous })
    }
    if (mode === 'contended') {
      const busy = await c.pool.connect()
      setTimeout(() => busy.release(), 2700)
    }
    if (mode === 'interrupted') await delay(4200)
    console.log({ mode, setupMs: stage - start, first })
    await runSimulator(
      async () => {
        const r = await advanceMatch(c.db, 'demo', 'auto')
        if (r.kind === 'committed') {
          stamps.push(+r.at)
          console.info(JSON.stringify({ mode, r }))
          if (stamps.length === 3) stop.abort()
        }
        return r
      },
      stop.signal,
      { trace: true },
    )
    const gaps = stamps.slice(1).map((n, i) => n - stamps[i]!)
    console.info({ mode, gaps })
    assert.equal(stamps.length, 3)
    if (mode === 'prefilled' && !process.argv.includes('--late-hubs'))
      assert(stamps[0]! - previous <= 3000)
    if (mode !== 'interrupted') assert(gaps.every((t) => t > 0 && t <= 3000))
  } finally {
    clearTimeout(timer)
    await c.close()
  }
}
