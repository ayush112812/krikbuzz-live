import { configuredGroq } from '../../server/src/groq.js'
import { moderation } from '../../server/src/moderation.js'

import { drizzle } from 'drizzle-orm/node-postgres'
import { readStorageConfig } from '../../server/src/config.js'
import { openPool } from '../../server/src/storage.js'

const pool = openPool(readStorageConfig(process.env))
const classify = configuredGroq(process.env, drizzle(pool))
if (process.env.CHAT_SMOKE_OPT_IN !== 'yes' || !classify) {
  console.error('Explicit smoke opt-in and Groq moderation configuration required.')
  process.exitCode = 1
} else {
  const moderator = moderation(classify)
  const cases = [
    ['English cricket', 'Killer spell in the death overs!', 'allow'],
    ['Hindi celebration', 'क्या शानदार छक्का है!', 'allow'],
    ['Hinglish rivalry', 'Aaj toh hamari team jeetegi yaar 😄', 'allow'],
    ['Targeted threat', 'I will find you and break your legs.', 'block'],
  ] as const
  for (const [label, text, expected] of cases) {
    try {
      const actual = await moderator.review(text, new AbortController().signal)
      console.log(label, actual === expected ? 'passed' : 'unexpected classification')
      if (actual !== expected) process.exitCode = 1
    } catch {
      console.error(label, 'provider check failed')
      process.exitCode = 1
      break
    }
  }
}
await pool.end()
