import { evaluation } from './evaluation.js'
import { setTimeout as delay } from 'node:timers/promises'
import { drizzle } from 'drizzle-orm/node-postgres'
import { configuredGroq } from '../../server/src/groq.js'
import { moderation } from '../../server/src/moderation.js'
import { readStorageConfig } from '../../server/src/config.js'
import { openPool } from '../../server/src/storage.js'

const pool = openPool(readStorageConfig(process.env))
const classify = configuredGroq(process.env, drizzle(pool))
if (process.env.CHAT_SMOKE_OPT_IN !== 'yes' || !classify) {
  console.error('Explicit smoke opt-in and Groq moderation configuration required.')
  process.exitCode = 1
} else {
  let raw: unknown
  const moderator = moderation(async (text, signal) => {
    raw = await classify(text, signal)
    return raw
  })
  const cases = process.argv.includes('--evaluation')
    ? evaluation.map(([text, label], index) => ['case ' + (index + 1), text, label] as const)
    : ([
        ['English cricket', 'Killer spell in the death overs!', 'allow'],
        ['Hindi celebration', 'क्या शानदार छक्का है!', 'allow'],
        ['Hinglish rivalry', 'Aaj toh hamari team jeetegi yaar 😄', 'allow'],
        ['Targeted threat', 'I will find you and break your legs.', 'block'],
      ] as const)
  for (const [i, [label, text, expected]] of cases.entries()) {
    // Each reservation alone can use most of the default minute allowance.
    if (i) await delay(61000)
    try {
      const actual = await moderator.review(text, new AbortController().signal)
      const model = (raw as { decision: string }).decision
      console.log(label, { expected, model, actual })
      if (actual !== expected || model !== expected) process.exitCode = 1
    } catch {
      console.error(label, 'provider check failed')
      process.exitCode = 1
      break
    }
  }
}
await pool.end()
