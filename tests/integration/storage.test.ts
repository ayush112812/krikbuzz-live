import { expect, it } from 'vitest'
import { createApp } from '../../server/src/app.js'
import { createStorage, migrateDatabase, openPool } from '../../server/src/storage.js'

import { fixture, verifyDatabase } from '../fixture.js'

it('verifies the test database and limited role before applying migrations twice', async () => {
  const pool = openPool(fixture)
  try {
    await verifyDatabase(pool)
    await migrateDatabase(pool)
    await migrateDatabase(pool)
    const rows = await pool.query('SELECT hash FROM drizzle.__drizzle_migrations')
    expect(rows.rowCount).toBe(9)
    expect(new Set(rows.rows.map((row) => row.hash)).size).toBe(9)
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
