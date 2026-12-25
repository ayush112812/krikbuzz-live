import { drizzle } from 'drizzle-orm/node-postgres'
import { readStorageConfig } from './config.js'
import { openPool } from './storage.js'
import { diagnostics, reopen, activate } from './recovery.js'

async function main() {
  const pool = openPool(readStorageConfig(process.env), 1)
  try {
    const db = drizzle(pool)
    const args = process.argv.slice(2)
    if (!args.length) return console.info(JSON.stringify(await diagnostics(db)))
    if (args.length !== 2) throw new Error()
    if (args[0] === '--activate' && (args[1] === 'commentary' || args[1] === 'summary')) {
      console.info({ afterSeq: await activate(db, args[1]) })
      return
    }
    if (args[0] !== '--retry-failed' || !/^\d{1,9}$/.test(args[1]!)) throw new Error()
    await reopen(db, Number(args[1]))
    console.info('One retry authorized')
  } finally {
    await pool.end()
  }
}
main().catch(() => {
  console.error('Queue command refused. Check arguments, job eligibility and storage.')
  process.exitCode = 1
})
