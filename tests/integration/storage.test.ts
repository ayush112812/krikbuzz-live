import { expect, it } from 'vitest'
import { createApp } from '../../server/src/app.js'
import { createStorage, migrateDatabase, openPool } from '../../server/src/storage.js'

// Never inherit the development connection or accept a target from the test runner.
const fixture = {
  port: 0,
  postgres: {
    connectionString: 'postgresql://krikbuzz_test@127.0.0.1:15433/krikbuzz_test',
    password: 'local-test',
  },
  redisUrl: 'redis://127.0.0.1:56379',
}

it('verifies the test database and limited role before applying migrations twice', async () => {
  const pool = openPool(fixture)
  try {
    const result = await pool.query(
      'SELECT current_database() AS db, current_user AS role, rolsuper FROM pg_roles WHERE rolname = current_user',
    )
    expect(result.rows).toEqual([{ db: 'krikbuzz_test', role: 'krikbuzz_test', rolsuper: false }])
    await migrateDatabase(pool)
    await migrateDatabase(pool)
    const rows = await pool.query('SELECT hash FROM drizzle.__drizzle_migrations')
    expect(rows.rowCount).toBe(1)
  } finally {
    await pool.end()
  }
  expect(pool.totalCount).toBe(0)
})

it('checks PostgreSQL and Redis on concurrent requests and closes both clients', async () => {
  const storage = createStorage(fixture)
  const app = createApp(storage, false)
  try {
    await app.ready()
    const replies = await Promise.all([app.inject('/api/ready'), app.inject('/api/ready')])
    for (const reply of replies) {
      expect(reply.statusCode).toBe(200)
      expect(reply.json()).toEqual({ status: 'ready' })
    }
  } finally {
    await app.close()
  }
})
