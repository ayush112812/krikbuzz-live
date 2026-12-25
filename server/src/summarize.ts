import { setTimeout as delay } from 'node:timers/promises'
import { activate } from './recovery.js'
import { activation } from './activation.js'
import { markProgress } from './progress.js'
import { drizzle } from 'drizzle-orm/node-postgres'
import { readStorageConfig } from './config.js'
import { selectedGroq } from './groq.js'
import { redisLink, summaryChannel } from './redis.js'
import { openPool } from './storage.js'
import { runSummary, summarySettings } from './summary-worker.js'

async function main() {
  const env = process.env
  if (
    (env.NODE_ENV === 'production' && !activation(env)) ||
    env.SUMMARY_PROVIDER !== 'groq' ||
    env.SUMMARY_OPT_IN !== 'yes'
  )
    return console.info('Summaries disabled')
  const provider = selectedGroq(env, env.SUMMARY_MODEL || 'openai/gpt-oss-20b')
  if (!provider) throw new Error()
  const args = process.argv.slice(2)
  if (args.length && (args.length !== 2 || args[0] !== '--seq' || !/^[1-9]\d{0,8}$/.test(args[1]!)))
    throw new Error()
  const only = args.length ? Number(args[1]) : undefined
  const settings = summarySettings(provider, env)
  const config = readStorageConfig(env)
  const pool = openPool(config, 1)
  const db = drizzle(pool)
  const redis = redisLink(config.redisUrl)
  const stop = new AbortController()
  for (const event of ['SIGINT', 'SIGTERM', 'disconnect']) process.once(event, () => stop.abort())
  try {
    if (env.AI_PROFILE === 'continuous') settings.afterSeq = await activate(db, 'summary')
    await redis.start()
    while (!stop.signal.aborted) {
      try {
        const status = await runSummary(db, settings, stop.signal, only)
        markProgress()
        if (status !== 'idle' || only) console.info({ summary: status })
        if (status === 'ready' || status === 'failed')
          await redis
            .run((c) => c.publish(summaryChannel(config.namespace), 'demo'))
            .catch(() => undefined)
        if (only) {
          if (status !== 'ready') process.exitCode = 1
          return
        }
      } catch {
        if (only) throw new Error()
        console.warn('Summary processing unavailable. Retrying after a pause.')
      }
      await delay(5000, undefined, { signal: stop.signal }).catch(() => undefined)
    }
  } finally {
    await redis.close()
    await pool.end()
  }
}
main().catch(() => {
  console.error('Summary worker failed. Check configuration and storage.')
  process.exitCode = 1
})
