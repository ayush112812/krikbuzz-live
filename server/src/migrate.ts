import { readConfig } from './config.js'
import { migrateDatabase, openPool } from './storage.js'

async function run() {
  const pool = openPool(readConfig(process.env))
  try {
    await migrateDatabase(pool)
    console.log('PostgreSQL migrations applied')
  } finally {
    await pool.end()
  }
}

run().catch(() => {
  console.error('Migration failed. Check local configuration and PostgreSQL availability.')
  process.exitCode = 1
})
