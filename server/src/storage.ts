import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { createClient } from 'redis'
import type { Config } from './config.js'
import { withClient } from './transaction.js'

export function openPool(config: Config) {
  // pg would overwrite a separately supplied password with the URL's empty password.
  const url = new URL(config.postgres.connectionString)
  const pool = new pg.Pool({
    host: url.hostname,
    port: Number(url.port),
    database: url.pathname.slice(1),
    user: url.username,
    password: config.postgres.password,
    max: 5,
    connectionTimeoutMillis: 2000,
    query_timeout: 3000,
  })
  pool.on('error', () => console.warn('Idle PostgreSQL connection lost'))
  return pool
}

export async function migrateDatabase(pool: pg.Pool) {
  await withClient(pool, (client) =>
    migrate(drizzle(client), {
      migrationsFolder: fileURLToPath(new URL('../drizzle/', import.meta.url)),
    }),
  )
}

export function createStorage(config: Config) {
  const pool = openPool(config)
  const redis = createClient({
    url: config.redisUrl,
    socket: { connectTimeout: 2000, reconnectStrategy: false },
    disableOfflineQueue: true,
  })
  redis.on('error', () => console.warn('Redis connection unavailable'))

  // Concurrent probes share one connection attempt. A later probe can retry after a failure.
  let probing: Promise<void> | undefined
  async function pingRedis() {
    if (!redis.isOpen) await redis.connect()
    const pong = await redis.withCommandOptions({ timeout: 2000 }).ping()
    if (pong !== 'PONG') throw new Error('Unexpected Redis response')
  }
  async function probe() {
    const [pgResult, redisResult] = await Promise.allSettled([pool.query('SELECT 1'), pingRedis()])
    if (pgResult.status === 'rejected' || redisResult.status === 'rejected') {
      throw new Error('Storage unavailable')
    }
  }
  return {
    db: drizzle(pool),
    check() {
      probing ??= probe().finally(() => {
        probing = undefined
      })
      return probing
    },
    async close() {
      await probing?.catch(() => undefined)
      if (redis.isOpen) redis.destroy()
      await pool.end()
    },
  }
}

export type Storage = ReturnType<typeof createStorage>
