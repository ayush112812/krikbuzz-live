import { drizzle } from 'drizzle-orm/node-postgres'
import { readConfig } from './config.js'
import { seedDemo } from './demo.js'
import { openPool } from './storage.js'

async function seed() {
  const pool = openPool(readConfig(process.env))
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
