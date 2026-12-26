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
  const [mode, sequence, attempts] = args
  const retry = mode === '--recover-failed'
  const rollout = mode === '--live-after'
  if (
    args.length &&
    (args.length !== (retry ? 3 : 2) ||
      (!retry && !rollout && mode !== '--seq') ||
      !/^[1-9]\d{0,8}$/.test(sequence!) ||
      (retry && !/^[1-3]$/.test(attempts!)) ||
      ((retry || rollout) && env.AI_PROFILE !== 'continuous'))
  )
    throw new Error()
  const only = args.length && !rollout ? Number(sequence) : undefined
  const settings = summarySettings(provider, env)
  const config = readStorageConfig(env)
  const pool = openPool(config, 1)
  const db = drizzle(pool)
  const redis = redisLink(config.redisUrl)
  const stop = new AbortController()
  for (const event of ['SIGINT', 'SIGTERM', 'disconnect']) process.once(event, () => stop.abort())
  try {
    if (env.AI_PROFILE === 'continuous') {
      if (args.length) {
        // Operator modes never create, advance or override the durable boundary.
        const boundary = await pool.query(
          "select after_seq from ai_activation where feature='summary'",
        )
        if (!boundary.rowCount) throw new Error()
        settings.afterSeq = Math.max(boundary.rows[0].after_seq, rollout ? Number(sequence) : 0)
      } else settings.afterSeq = await activate(db, 'summary')
    }
    await redis.start()
    while (!stop.signal.aborted) {
      try {
        const status = await runSummary(
          db,
          settings,
          stop.signal,
          only,
          retry ? Number(attempts) : undefined,
        )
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
