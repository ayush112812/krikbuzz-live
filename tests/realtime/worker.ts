import assert from 'node:assert/strict'
import type { Socket } from 'node:net'
import { createApp } from '../../server/src/app.js'
import { startPublisher } from '../../server/src/publisher.js'
import type { HubStatus } from '../../server/src/realtime.js'
import { createStorage, openPool } from '../../server/src/storage.js'
import { fixture, verifyDatabase } from '../fixture.js'
import type { Setup } from './cluster.js'
import { clock, observePool } from './probes.js'

// IPC exists only in the isolated fixture. No HTTP controls or public diagnostics.
async function launch(options: Setup) {
  const { schema, role, redisUrl, key } = options
  assert(/^simulation_[0-9a-f]{32}$/.test(schema))
  assert(/^redis:\/\/127\.0\.0\.1:\d+$/.test(redisUrl))
  const config = { ...fixture, namespace: schema, redisUrl }
  const search = '-c search_path=' + schema
  if (role === 'publisher') {
    const pool = openPool(config, 3)
    pool.options.options = search
    await verifyDatabase(pool)
    function crash(stage: Setup['crash']) {
      if (options.crash === stage) process.exit(42)
    }
    const publisher = startPublisher(pool, redisUrl, schema, {
      beforePublish: async () => crash('before'),
      afterPublish: async () => crash('after'),
    })
    process.on('message', () => process.send!(publisher.status()))
    process.once('disconnect', async () => {
      await publisher.close()
      await pool.end()
    })
    process.send!({ pid: process.pid })
    return
  }
  const storage = createStorage(config)
  let metrics: ReturnType<typeof observePool> | undefined
  storage.db.$client.options.options = search
  storage.db.$client.options.application_name = schema + '_' + role
  await verifyDatabase(storage.db.$client)
  let status!: () => HubStatus
  let slow: Socket | undefined
  let corked = false
  let fail = options.failRead
  const app = createApp(storage, false, Buffer.from(key, 'hex'), {
    instance: role,
    postgresHints: options.postgresHints ?? true,
    pollMs: options.pollMs ?? 250,
    authWindowMs: options.authWindowMs ?? 60000,
    maxBufferedBytes: options.slow ? 8192 : 512 * 1024,
    hooks: {
      status: (read) => {
        status = read
      },
      hint: (seq) => {
        metrics?.hint(seq)
        return true
      },
      redisHint: (seq) => {
        metrics?.redis(seq)
        return !options.drop?.includes(seq)
      },
      dispatched: (seq) => metrics?.dispatched(seq),
      async dispatch(since) {
        metrics?.dispatch(since + 1)
        if (fail) {
          fail = false
          throw new Error('Interrupted history read')
        }
      },
    },
  })
  if (options.slow)
    app.server.once('connection', (socket) => {
      slow = socket
    })
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 })
    process.on('message', (command) => {
      if (command === 'cork' && slow && !corked) {
        slow.cork()
        corked = true
      }
      if (command === 'uncork') slow?.uncork()
      if (command === 'start') metrics ??= observePool(storage.db.$client)
      process.send!({
        ...status(),
        clock: clock(),
        metrics: command === 'report' ? metrics?.report() : undefined,
      })
    })
    process.once('disconnect', () => void app.close())
    process.send!({ pid: process.pid, origin })
  } catch (error) {
    await app.close()
    throw error
  }
}

process.once('message', (options: Setup) => {
  void launch(options).catch(() => {
    console.error('Isolated worker startup failed')
    process.exit(1)
  })
})
