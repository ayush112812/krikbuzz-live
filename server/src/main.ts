import { createApp } from './app.js'
import { configuredAsk } from './ask.js'
import { readConfig } from './config.js'
import { createStorage } from './storage.js'
import { configuredGroq } from './groq.js'
import { moderation } from './moderation.js'

async function start() {
  const config = readConfig(process.env)
  const storage = createStorage(config)
  const classify = configuredGroq(process.env, storage.db)
  if (!classify) console.warn('Chat moderation is not configured. Chat is read-only.')
  const app = createApp(
    storage,
    true,
    config.signingKey,
    {
      instance: config.instance,
    },
    classify && moderation(classify),
    config.trustedProxy,
    configuredAsk(process.env),
  )
  try {
    await app.listen({ host: config.host, port: config.port })
  } catch (error) {
    await app.close()
    throw error
  }

  async function shutdown() {
    try {
      await app.close()
    } catch {
      console.error('Shutdown failed')
      process.exitCode = 1
    }
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
  process.once('disconnect', shutdown)
}

start().catch(() => {
  console.error('Cannot start API. Check the local configuration and port.')
  process.exitCode = 1
})
