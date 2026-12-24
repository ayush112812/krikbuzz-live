import { drizzle } from 'drizzle-orm/node-postgres'
import { readStorageConfig } from './config.js'
import { seedDemo } from './demo.js'
import { openPool } from './storage.js'

async function seed() {
  const pool = openPool(readStorageConfig(process.env))
  try {
    console.log((await seedDemo(drizzle(pool))) ? 'Demo created' : 'Existing demo preserved')
  } finally {
    await pool.end()
  }
}
seed().catch(() => {
  console.error('Demo seed failed. Check local storage and migrations.')
  process.exitCode = 1
})
