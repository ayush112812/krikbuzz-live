import assert from 'node:assert/strict'
import { runSimulator } from '../../server/src/simulator.js'
import { advanceMatch } from '../../server/src/writer.js'
import { isolatedMatch } from '../match-fixture.js'

const deliveries = 31

async function measure() {
  const { db, pool, close } = await isolatedMatch()
  const stop = new AbortController()
  const timeout = setTimeout(() => stop.abort(), 120_000)
  const commits: { seq: number; observed: number }[] = []
  try {
    await runSimulator(async () => {
      const result = await advanceMatch(db, 'demo', 'auto')
      // The writer resolves after COMMIT. Record the acknowledgement on one monotonic clock.
      if (result.kind === 'committed') {
        commits.push({ seq: result.seq, observed: performance.now() })
        if (commits.length === deliveries) stop.abort()
      }
      return result
    }, stop.signal)
    assert.equal(commits.length, deliveries)
    const { rows } = await pool.query("SELECT seq FROM balls WHERE match_id = 'demo' ORDER BY seq")
    assert.deepEqual(
      rows.map((row) => row.seq),
      commits.map((c) => c.seq),
    )
    assert.deepEqual(
      commits.map((c) => c.seq),
      Array.from({ length: deliveries }, (_, i) => i + 1),
    )
    const gaps = commits
      .slice(1)
      .map((c, i) => c.observed - commits[i]!.observed)
      .sort((a, b) => a - b)
    const overThreeSeconds = gaps.filter((gap) => gap > 3000).length
    const middle = Math.floor(gaps.length / 2)
    console.log(
      JSON.stringify({
        deliveries: commits.length,
        intervals: gaps.length,
        minMs: gaps[0],
        medianMs: gaps.length % 2 ? gaps[middle] : (gaps[middle - 1]! + gaps[middle]!) / 2,
        p95Ms: gaps[Math.ceil(gaps.length * 0.95) - 1],
        maxMs: gaps.at(-1),
        overThreeSeconds,
      }),
    )
    assert.equal(overThreeSeconds, 0)
  } finally {
    clearTimeout(timeout)
    await close()
  }
}

measure().catch(() => {
  console.error(
    'Timing verification failed. Check the isolated test database and delivery intervals.',
  )
  process.exitCode = 1
})
