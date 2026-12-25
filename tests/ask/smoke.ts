import { existsSync } from 'node:fs'
import { drizzle } from 'drizzle-orm/node-postgres'
import { readStorageConfig } from '../../server/src/config.js'
import { openPool } from '../../server/src/storage.js'
import { setting } from '../../server/src/inference.js'
import { configuredAsk, requestPlan } from '../../server/src/ask.js'
import { references } from '../../server/src/ask-plan.js'
import { checkPlan } from '../../server/src/ask-check.js'
import { answer } from '../../server/src/ask-stats.js'
import { fixtureGame } from './game.js'

// All inputs and expected results are synthetic. Only the shared ledger uses
// the local app database. No current match, account or message is read.
const cases = [
  ['Who is the top scorer?', 'get_leaders', 'runs', 'Leader · P. Das (14 runs from 6 balls).'],
  ['Abhi score kya hai?', 'get_match_state', 'score', 'Coast 25/2 after 1.1 overs.'],
  ['How many wides were bowled?', 'get_extras', 'wide', 'Wides · 1 delivery, 2 runs.'],
] as const
async function run() {
  const env = process.env
  // A saved .env cannot grant permission, increase the count or supply a key.
  if (
    env.CI ||
    env.NODE_ENV === 'production' ||
    env.ASK_SMOKE_OPT_IN !== 'synthetic' ||
    !env.GROQ_API_KEY?.trim()
  )
    throw new Error('Explicit opt-in required')
  const count = setting(env, 'ASK_SMOKE_REQUESTS', 1, cases.length)
  const allowance = setting(env, 'ASK_SMOKE_TOKENS', 3800, 11400)
  if (allowance < 3800 * count) throw new Error('Insufficient smoke allowance')
  if (existsSync('.env')) process.loadEnvFile('.env')
  const settings = configuredAsk({ ...env, ASK_PROVIDER: 'groq', ASK_MAX_TOKENS: '512' })
  if (!settings || env.CI) throw new Error('Provider unavailable')
  const { snapshot, rows } = fixtureGame()
  const pool = openPool(readStorageConfig(env), 1)
  try {
    const db = drizzle(pool)
    for (const [question, name, metric, expected] of cases.slice(0, count)) {
      const refs = references(question, snapshot.game)
      if ('status' in refs) throw new Error('Invalid fixture')
      const proposal = await requestPlan(
        db,
        settings,
        question,
        refs,
        new AbortController().signal,
        3800,
      )
      const queries = checkPlan(proposal, refs, snapshot.game)
      const selection = Array.isArray(queries)
        ? queries.map((q) => ({ name: q.name, metric: q.metric }))
        : []
      const correctPlan =
        selection.length === 1 && selection[0]!.name === name && selection[0]!.metric === metric
      const result = answer(snapshot, rows, queries, refs)
      const correctAnswer = result.status === 'answered' && result.answer === expected
      console.info(
        JSON.stringify({ selection, correctPlan, correctAnswer, asOfSeq: result.asOfSeq }),
      )
      if (!correctPlan || !correctAnswer) throw new Error('Unverified answer')
    }
  } finally {
    await pool.end()
  }
}
run().catch(() => {
  console.error(
    'Ask verification incomplete. Check temporary permission, model, local database and budget. Verify usage before retrying.',
  )
  process.exitCode = 1
})
