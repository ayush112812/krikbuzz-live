import { signupRequest } from '@krikbuzz/shared'
import { drizzle } from 'drizzle-orm/node-postgres'
import { readStorageConfig } from './config.js'
import { createAccount } from './accounts.js'
import { openPool } from './storage.js'

async function run() {
  const role = process.argv[2]
  const input = signupRequest.safeParse({
    name: process.env.ACCOUNT_NAME,
    email: process.env.ACCOUNT_EMAIL,
    password: process.env.ACCOUNT_PASSWORD,
  })
  if (!input.success || (role !== 'admin' && role !== 'fan')) {
    console.error(
      'Supply fan or admin and valid ACCOUNT_EMAIL, ACCOUNT_NAME and ACCOUNT_PASSWORD values.',
    )
    process.exitCode = 1
    return
  }
  const pool = openPool(readStorageConfig(process.env))
  try {
    const user = await createAccount(drizzle(pool), input.data, role)
    if (!user) {
      console.error('Email already registered. Existing account unchanged.')
      process.exitCode = 1
      return
    }
    console.log('Account created.')
  } finally {
    await pool.end()
  }
}
run().catch(() => {
  console.error('Account creation failed. Check local configuration and migrations.')
  process.exitCode = 1
})
