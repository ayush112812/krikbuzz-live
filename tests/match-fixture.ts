import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { drizzle } from 'drizzle-orm/node-postgres'
import { seedDemo } from '../server/src/demo.js'
import { openPool } from '../server/src/storage.js'
import { withClient } from '../server/src/transaction.js'
import { fixture, verifyDatabase } from './fixture.js'

// Concurrent writers must be able to commit for real, so a rollback-only fixture won't work.
// Give each run its own demo and real constraints without touching existing match history.
export async function isolatedMatch(seed = 1, legacySource?: string) {
  const schema = 'simulation_' + randomUUID().replaceAll('-', '')
  function connect() {
    const pool = openPool(fixture)
    pool.options.options = '-c search_path=' + schema
    return pool
  }
  const pool = connect()
  const db = drizzle(pool)
  let created = false
  async function close() {
    try {
      if (created) await pool.query('DROP SCHEMA ' + schema + ' CASCADE')
    } finally {
      await pool.end()
    }
  }
  try {
    await verifyDatabase(pool)
    await pool.query('CREATE SCHEMA ' + schema)
    created = true
    const migrationsFolder = fileURLToPath(new URL('../server/drizzle/', import.meta.url))
    const migrations = readMigrationFiles({ migrationsFolder })
    // Match the migrator's atomic DDL. A separate durable commit for every
    // statement adds avoidable WAL flushes before each isolated match.
    await withClient(pool, (client) =>
      drizzle(client).transaction(async (tx) => {
        for (const migration of legacySource ? migrations.slice(0, 3) : migrations) {
          for (const statement of migration.sql) {
            // Drizzle qualifies foreign keys with the default schema.
            const ddl = statement
              .replaceAll('"public".', schema + '.')
              .replace('SCHEMA public ', 'SCHEMA ' + schema + ' ')
            await tx.execute(sql.raw(ddl))
          }
        }
      }),
    )
    if (legacySource) {
      if (!/^simulation_[a-f0-9]{32}$/.test(legacySource))
        throw new Error('Expected fixture schema')
      await db.transaction(async (tx) => {
        for (const table of ['matches', 'games', 'balls', 'innings_summaries']) {
          // Project real deliveries into the old schema without post-migration columns.
          await tx.execute(
            sql.raw(
              'INSERT INTO ' +
                table +
                ' SELECT (jsonb_populate_record(NULL::' +
                table +
                ', to_jsonb(src))).* FROM ' +
                legacySource +
                '.' +
                table +
                ' src',
            ),
          )
        }
      })
    } else await seedDemo(db, seed)
    return { schema, pool, db, connect, close }
  } catch (error) {
    await close()
    throw error
  }
}
