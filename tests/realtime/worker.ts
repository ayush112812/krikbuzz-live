import assert from 'node:assert/strict'
import type { Socket } from 'node:net'
import { createApp } from '../../server/src/app.js'
import { startPublisher } from '../../server/src/publisher.js'
import type { HubStatus } from '../../server/src/realtime.js'
import { openPool } from '../../server/src/storage.js'
import { fixture, testStorage, verifyDatabase } from '../fixture.js'
import { fixtureModerator } from '../moderation/fixture.js'
import { meteredModeration } from '../../server/src/groq.js'
import { moderation } from '../../server/src/moderation.js'
import { fake } from '../commentary/fake.js'
import { setTimeout as delay } from 'node:timers/promises'
import { askSettings } from '../../server/src/ask.js'
import { moderationCases } from '../ai/cases.js'
import { fixtureAsk } from '../ask/fixture.js'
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
    if (options.parked) {
      // Import the worker before prefill without publishing the fixture as live traffic.
      process.send!({ pid: process.pid })
      await new Promise((resolve) => process.once('message', resolve))
    }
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
    process.send!(options.parked ? publisher.status() : { pid: process.pid })
    return
  }
  const storage = await testStorage(schema, redisUrl, role)
  let metrics: ReturnType<typeof observePool> | undefined
  let status!: () => HubStatus
  let slow: Socket | undefined
  let corked = false
  let fail = options.failRead
  const continuous = { AI_PROFILE: 'continuous' }
  const moderator = options.continuous
    ? moderation(
        meteredModeration(
          storage.db,
          {
            ...fake(),
            prepare: (prompt) => ({
              reserved: 1600,
              send: async (signal) => {
                await delay(435, undefined, { signal })
                const decision = moderationCases.find(([t]) => t === prompt.data)?.[1]
                return { value: { decision }, usage: { inputTokens: 243, outputTokens: 32 } }
              },
            }),
          },
          continuous,
        ),
      )
    : options.metered
      ? moderation(
          meteredModeration(
            storage.db,
            {
              ...fake(),
              prepare: () => ({
                reserved: 1000,
                send: async () => ({ value: { decision: 'allow' } }),
              }),
            },
            { AI_RPD: '4' },
          ),
        )
      : options.chat
        ? fixtureModerator()
        : undefined
  const app = createApp(
    storage,
    false,
    Buffer.from(key, 'hex'),
    {
      instance: role,
      postgresHints: options.postgresHints ?? true,
      pollMs: options.pollMs ?? 250,
      authWindowMs: options.authWindowMs ?? 60000,
      maxBufferedBytes: options.slow ? 8192 : 512 * 1024,
      hooks: {
        chatHint: () => !options.dropChat,
        chatPublish: () => {
          if (options.failChatPublish) throw new Error('Interrupted chat publish')
          return true
        },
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
    },
    moderator,
    undefined,
    options.continuous
      ? askSettings(fixtureAsk().provider, continuous)
      : options.ask && fixtureAsk(options.ask),
  )
  if (options.slow)
    app.server.once('connection', (socket) => {
      slow = socket
    })
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 })
    // Startup can outlive the parent's readiness deadline. Close the late
    // hub without sending on a dead channel or masking the original timeout.
    if (!process.connected) return app.close()
    process.on('message', (command) => {
      if (command === 'cork' && slow && !corked) {
        slow.cork()
        corked = true
      }
      if (command === 'uncork') slow?.uncork()
      if (command === 'start') metrics ??= observePool(storage.db.$client, storage.live.$client)
      process.send!({
        ...status(),
        moderation: moderator?.status(),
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
