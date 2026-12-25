import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { advanceMatch } from '../../server/src/writer.js'
import { isolatedMatch } from '../match-fixture.js'

export async function withLoopbackApi(
  check: (origin: string, db: Awaited<ReturnType<typeof isolatedMatch>>['db']) => Promise<void>,
) {
  const match = await isolatedMatch()
  try {
    const { rows } = await match.pool.query('SELECT current_schema() AS name')
    const api = fork(new URL('./server.ts', import.meta.url), [rows[0].name])
    try {
      const [origin] = await once(api, 'message', { signal: AbortSignal.timeout(10000) })
      assert.equal(new URL(origin).hostname, '127.0.0.1')
      await check(origin, match.db)
    } finally {
      if (api.connected) api.disconnect()
      if (api.exitCode === null && api.signalCode === null) {
        const timeout = setTimeout(() => api.kill(), 5000)
        await once(api, 'exit')
        clearTimeout(timeout)
      }
      assert.equal(api.exitCode, 0, 'The isolated API did not shut down cleanly')
    }
  } finally {
    await match.close()
  }
}

export async function prefill(db: NodePgDatabase, since: number, previous = 0) {
  for (let seq = 1; seq <= since; seq++) {
    await db.execute(sql`UPDATE matches SET next_due_at = clock_timestamp() WHERE id = 'demo'`)
    const result = await advanceMatch(db, 'demo', 'auto')
    assert.equal(result.kind, 'committed')
    assert.equal(result.seq, previous + seq)
  }
}

export async function until(test: () => boolean, timeout: number, reason: string) {
  const deadline = performance.now() + timeout
  while (!test()) {
    assert(performance.now() < deadline, reason)
    await delay(10)
  }
}

export function distribution(values: number[]) {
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
