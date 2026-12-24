import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { createAccount } from '../server/src/accounts.js'
import { createStorage, migrateDatabase, openPool } from '../server/src/storage.js'

// Never inherit a target from the caller's environment.
export const fixture = {
  port: 4311,
  namespace: 'test_' + randomUUID(),
  postgres: {
    connectionString: 'postgresql://krikbuzz_test@127.0.0.1:15433/krikbuzz_test',
    password: 'local-test',
  },
  redisUrl: 'redis://127.0.0.1:56379',
}

export async function verifyDatabase(pool: pg.Pool) {
  const { rows } = await pool.query(
    'SELECT current_database() AS db, current_user AS role, rolsuper FROM pg_roles WHERE rolname = current_user',
  )
  if (
    rows.length !== 1 ||
    rows[0].db !== 'krikbuzz_test' ||
    rows[0].role !== 'krikbuzz_test' ||
    rows[0].rolsuper !== false
  )
    throw new Error('Unexpected test database or role')
}

// HTTP, live dispatch and LISTEN must all see the same isolated match.
export async function testStorage(schema: string, redisUrl = fixture.redisUrl, role = 'test') {
  if (!/^simulation_[0-9a-f]{32}$/.test(schema)) throw new Error('Expected fixture schema')
  const storage = createStorage({ ...fixture, namespace: schema, redisUrl })
  try {
    for (const pool of [storage.db.$client, storage.live.$client]) {
      pool.options.options = '-c search_path=' + schema
      pool.options.application_name = schema + '_' + role
      await verifyDatabase(pool)
    }
    return storage
  } catch (error) {
    await storage.close()
    throw error
  }
}

// Drizzle query errors can include the bound hash. Keep fixture failures
// visible without letting the test runner print account parameters.
export async function createTestAccount(...args: Parameters<typeof createAccount>) {
  try {
    return await createAccount(...args)
  } catch {
    throw new Error('Could not create isolated test account')
  }
}

export async function testPool() {
  const pool = openPool(fixture)
  try {
    await verifyDatabase(pool)
    await migrateDatabase(pool)
    return pool
  } catch (error) {
    await pool.end()
    throw error
  }
}
