import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { recentBalls } from './cache.js'
import { redisLink } from './redis.js'
import type { Config } from './config.js'
import { withClient } from './transaction.js'

export function openPool(config: Config, max = 5, simulator = false) {
  // pg would overwrite a separately supplied password with the URL's empty password.
  const url = new URL(config.postgres.connectionString)
  const pool = new pg.Pool({
    host: url.hostname,
    port: Number(url.port),
    database: url.pathname.slice(1),
    user: url.username,
    password: config.postgres.password,
    max,
    connectionTimeoutMillis: simulator ? 250 : 2000,
    ...(simulator && { lock_timeout: 180, statement_timeout: 1000 }),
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
  // Keep the five-session budget. Only the serialized live delivery reads
  // use the reserved slot, even when HTTP and LISTEN occupy all four others.
  const pool = openPool(config, 4)
  const live = openPool(config, 1)
  const commands = redisLink(config.redisUrl)
  const cache = recentBalls(commands, config.namespace)

  // Concurrent probes share one connection attempt. A later probe can retry after a failure.
  let probing: Promise<void> | undefined
  async function pingRedis() {
    await commands.start()
    const pong = await commands.run((c) => c.ping())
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
    live: drizzle(live),
    transport: { commands, cache, namespace: config.namespace, url: config.redisUrl },
    check() {
      probing ??= probe().finally(() => {
        probing = undefined
      })
      return probing
    },
    async close() {
      await probing?.catch(() => undefined)
      await commands.close()
      await Promise.all([pool.end(), live.end()])
    },
  }
}

export type Storage = ReturnType<typeof createStorage>
