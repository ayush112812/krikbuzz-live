import { setTimeout as delay } from 'node:timers/promises'
import { drizzle } from 'drizzle-orm/node-postgres'
import { cloudflare } from '../../server/src/cloudflare.js'
import { compactCommentary } from '../../server/src/commentary-prompt.js'
import { groqProvider } from '../../server/src/groq.js'
import { account, invoke, limits, prepare, reserve } from '../../server/src/inference.js'
import { readStorageConfig } from '../../server/src/config.js'
import { openPool } from '../../server/src/storage.js'
import { matchTransaction } from '../../server/src/transaction.js'
import { commentaryCases, quality } from './cases.js'
import { distribution } from '../realtime/loopback.js'

async function compare() {
  const env = process.env
  if (
    process.argv.length !== 2 ||
    env.CI ||
    env.NODE_ENV === 'production' ||
    env.AI_COMPARE !== '10-pairs' ||
    !env.GROQ_API_KEY?.trim() ||
    !env.CLOUDFLARE_API_TOKEN ||
    !env.CLOUDFLARE_ACCOUNT_ID
  )
    throw new Error()
  const fixtures = commentaryCases()
  const providers = [
    cloudflare(env.CLOUDFLARE_ACCOUNT_ID, env.CLOUDFLARE_API_TOKEN),
    groqProvider(env.GROQ_API_KEY, 'openai/gpt-oss-20b'),
  ]
  const batch = providers.map((provider) => {
    const items = [0, 1, 3, 4, 5, 6, 7, 9, 18, 22].map((i) => {
      const ball = fixtures[i]!
      const { prompt, validate } = compactCommentary(
        ball,
        provider.name === 'cloudflare' ? 16 : 128,
      )
      return { seq: ball.seq, validate, call: prepare(provider, prompt) }
    })
    if (items.some((i) => i.call.reserved > 1200)) throw new Error()
    return { provider, items }
  })
  // Local development ledger, shared with all other callers. Never load a key from disk.
  const pool = openPool(readStorageConfig(env), 1)
  const db = drizzle(pool)
  try {
    for (const { provider, items } of batch) {
      const samples: number[] = [],
        lines: (string | null)[] = []
      let input = 0,
        output = 0,
        unknown = 0
      const started = performance.now()
      for (const { seq, validate, call } of items) {
        if (samples.length) await delay(16000)
        const denied = await matchTransaction(db, (tx) =>
          reserve(tx, call, limits({}, call.model, call.provider)),
        )
        if (denied) throw new Error()
        const response = await invoke(call, AbortSignal.timeout(10000), validate)
        await account(db, call, response)
        const { result, metrics } = response
        samples.push(metrics.latencyMs)
        lines.push(result.ok ? result.value : null)
        if (metrics.inputTokens === undefined || metrics.outputTokens === undefined) unknown++
        else {
          input += metrics.inputTokens
          output += metrics.outputTokens
        }
        console.info({ provider: provider.name, seq, line: lines.at(-1), ...metrics })
        if (!result.ok || unknown || response.waitMs) {
          process.exitCode = 1
          break
        }
      }
      const cf = provider.name === 'cloudflare'
      console.info({
        provider: provider.name,
        ...quality(lines),
        latencyMs: distribution(samples),
        pacedRpm: (samples.length * 60000) / (performance.now() - started),
        input,
        output,
        unknown,
        estimatedKnownUSD: (input * (cf ? 0.017 : 0.17) + output * (cf ? 0.112 : 0.36)) / 1e6,
        naturalness: 'Unrated. Review each printed line against the numbered fixture.',
      })
      if (process.exitCode) break
    }
  } finally {
    await pool.end()
  }
}
compare().catch(() => {
  console.error(
    'Comparison stopped. Check opt-in, local ledger, capacity and credentials privately.',
  )
  process.exitCode = 1
})
