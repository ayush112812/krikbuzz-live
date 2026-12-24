import { readStorageConfig } from './config.js'
import { migrateDatabase, openPool } from './storage.js'

async function run() {
  const pool = openPool(readStorageConfig(process.env, 'migration'))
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
