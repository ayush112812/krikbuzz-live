import { existsSync } from 'node:fs'
import { drizzle } from 'drizzle-orm/node-postgres'
import { readStorageConfig } from '../../server/src/config.js'
import { openPool } from '../../server/src/storage.js'
import { matchTransaction } from '../../server/src/transaction.js'
import { selectedGroq, moderationPrompt } from '../../server/src/groq.js'
import { decision } from '../../server/src/moderation.js'
import {
  account,
  invoke,
  limits,
  logCall,
  prepare,
  reserve,
  setting,
  type Prompt,
} from '../../server/src/inference.js'
import { commentaryPrompt } from '../../server/src/commentary-prompt.js'
import { askPrompt, plan, references } from '../../server/src/ask-plan.js'
import { checkPlan } from '../../server/src/ask-check.js'
import { answer } from '../../server/src/ask-stats.js'
import { fixtureGame } from '../ask/game.js'
import { syntheticInnings } from './summary.js'
import { moderationCases, commentaryCases } from './cases.js'

type Case = {
  prompt: Prompt
  validate: (raw: unknown) => unknown
  correct: (value: unknown) => boolean
}
function samples(): Case[] {
  const summary = syntheticInnings()
  const commentary = commentaryPrompt(commentaryCases()[3]!)
  const { snapshot, rows } = fixtureGame()
  const question = 'Who is the top scorer?'
  const refs = references(question, snapshot.game)
  if ('status' in refs) throw new Error()
  return [
    {
      ...summary,
      correct: (raw) => {
        const { summary: line, highlights } = raw as ReturnType<typeof summary.validate>
        console.info({ line, highlights })
        return (
          line.includes('25/2') &&
          line.includes('26') &&
          highlights.length === 3 &&
          new Set(highlights.map((h) => h.text)).size === 3 &&
          highlights.every((h) => h.from >= 1 && h.from <= h.through && h.through <= 122)
        )
      },
    },
    {
      prompt: moderationPrompt(moderationCases[0][0]),
      validate: (x) => decision.parse(x).decision,
      correct: (x) => x === moderationCases[0][1],
    },
    {
      ...commentary,
      correct: (line) => {
        console.info({ line })
        return typeof line === 'string' && /four|boundary/i.test(line)
      },
    },
    {
      prompt: askPrompt(question, refs.mentions, refs.sides),
      validate: (x) => plan.parse(x),
      correct: (value) => {
        const queries = checkPlan(plan.parse(value), refs, snapshot.game)
        const result = answer(snapshot, rows, queries, refs)
        const correctPlan =
          Array.isArray(queries) &&
          queries.length === 1 &&
          queries[0]!.name === 'get_leaders' &&
          queries[0]!.metric === 'runs'
        const correctAnswer = result.answer === 'Leader · P. Das (14 runs from 6 balls).'
        const evidence = result.evidence[0]?.through === 9
        console.info({ correctPlan, correctAnswer, evidence })
        return correctPlan && correctAnswer && evidence
      },
    },
  ]
}

async function main() {
  const env = process.env
  const mode = env.AI_SMOKE_OPT_IN
  if (
    env.CI ||
    env.NODE_ENV === 'production' ||
    !env.GROQ_API_KEY?.trim() ||
    !mode ||
    !['summary', 'moderation', 'four'].includes(mode) ||
    process.argv.length !== 2
  )
    throw new Error()
  const count = setting(env, 'AI_SMOKE_REQUESTS', 1, 4)
  const max = setting(env, 'AI_SMOKE_TOKENS', 3000, 12000)
  if (count !== (mode === 'four' ? 4 : 1) || max > count * 3000) throw new Error()
  if (existsSync('.env')) process.loadEnvFile('.env')
  if (env.CI || String(env.NODE_ENV) === 'production') throw new Error()
  const cases = samples().filter((x) => mode === 'four' || x.prompt.feature === mode)
  const calls = cases.map((c) => {
    const provider = selectedGroq(
      env,
      c.prompt.feature === 'ask' ? 'openai/gpt-oss-120b' : 'openai/gpt-oss-20b',
    )
    if (!provider) throw new Error()
    return { ...c, call: prepare(provider, c.prompt) }
  })
  if (calls.length !== count || calls.reduce((n, c) => n + c.call.reserved, 0) > max)
    throw new Error()
  const pool = openPool(readStorageConfig(env), 1)
  try {
    const db = drizzle(pool)
    for (const { call, validate, correct } of calls) {
      const denied = await matchTransaction(db, (tx) => reserve(tx, call, limits(env, call.model)))
      if (denied) throw new Error()
      const response = await invoke(call, AbortSignal.timeout(10000), validate)
      await account(db, call, response)
      logCall(call, response)
      const passed = response.result.ok && correct(response.result.value)
      console.info({ feature: call.feature, validated: response.result.ok, correct: passed })
      if (!passed) throw new Error()
    }
  } finally {
    await pool.end()
  }
}
main().catch(() => {
  console.error(
    'Controlled evaluation stopped. Check permission, local settings, budgets and recorded usage before any further attempt.',
  )
  process.exitCode = 1
})
