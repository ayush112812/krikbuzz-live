import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { runSimulator } from '../../server/src/simulator.js'
import { advanceMatch } from '../../server/src/writer.js'
import { withLoopbackApi } from './loopback.js'

withLoopbackApi(async (origin, db) => {
  const stop = new AbortController()
  const simulator = runSimulator(() => advanceMatch(db, 'demo', 'auto'), stop.signal)
  try {
    const script = fileURLToPath(new URL('../../scripts/check-live.mjs', import.meta.url))
    const client = spawn(process.execPath, [script, origin], { stdio: 'inherit', timeout: 60000 })
    const [code] = await once(client, 'exit')
    assert.equal(code, 0)
  } finally {
    stop.abort()
    await simulator
  }
}).catch(() => {
  console.error('Local reconnect verification failed. Check the test database and API.')
  process.exitCode = 1
})
