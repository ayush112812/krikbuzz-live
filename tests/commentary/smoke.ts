import { drizzle } from 'drizzle-orm/node-postgres'
import { readStorageConfig } from '../../server/src/config.js'
import { commentaryPrompt } from '../../server/src/commentary-prompt.js'
import { workerSettings } from '../../server/src/commentary.js'
import { selectedGroq } from '../../server/src/groq.js'
import { account, invoke, logCall, prepare, reserve } from '../../server/src/inference.js'
import { openPool } from '../../server/src/storage.js'
import { matchTransaction } from '../../server/src/transaction.js'
import { example } from './example.js'

async function check(env: NodeJS.ProcessEnv) {
  if (
    env.CI ||
    env.NODE_ENV === 'production' ||
    env.COMMENTARY_SMOKE_OPT_IN !== 'one' ||
    env.COMMENTARY_PROVIDER !== 'groq'
  )
    throw new Error('Explicit local opt-in required')
  const provider = selectedGroq(env, env.COMMENTARY_MODEL)
  if (!provider) throw new Error('Provider unavailable')
  const settings = workerSettings(provider, env)
  const { prompt, validate } = commentaryPrompt(
    example({ kind: 'bat', boundary: 4 }),
    settings.maxTokens,
  )
  const call = prepare(provider, prompt)
  const pool = openPool(readStorageConfig(env), 1)
  const db = drizzle(pool)
  try {
    const denied = await matchTransaction(db, (tx) => reserve(tx, call, settings.budget))
    if (denied) {
      console.error('No call made. Reservation denied', denied)
      process.exitCode = 1
      return
    }
    const response = await invoke(call, AbortSignal.timeout(settings.timeoutMs), validate)
    logCall(call, response)
    await account(db, call, response)
    if (!response.result.ok) {
      console.error('Commentary verification failed', response.result.error.kind)
      process.exitCode = 1
    } else console.info('Validated', response.result.value)
  } finally {
    await pool.end()
  }
}
check(process.env).catch(() => {
  console.error(
    'Check explicit opt-in, server configuration and local database. Verify usage before another attempt.',
  )
  process.exitCode = 1
})
