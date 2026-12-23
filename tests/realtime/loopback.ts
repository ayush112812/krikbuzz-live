import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { isolatedMatch } from '../match-fixture.js'

export async function withLoopbackApi(
  check: (origin: string, db: NodePgDatabase) => Promise<void>,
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
