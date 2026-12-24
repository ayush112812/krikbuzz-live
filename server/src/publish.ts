import { readStorageConfig } from './config.js'
import { startPublisher } from './publisher.js'
import { openPool } from './storage.js'

async function start() {
  const config = readStorageConfig(process.env)
  const pool = openPool(config, 3)
  const publisher = startPublisher(pool, config.redisUrl, config.namespace)
  await new Promise<void>((resolve) => {
    const stop = () => resolve()
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    process.once('disconnect', stop)
  })
  try {
    await publisher.close()
  } finally {
    await pool.end()
  }
}

start().catch(() => {
  console.error('Publisher startup or shutdown failed')
  process.exitCode = 1
})
