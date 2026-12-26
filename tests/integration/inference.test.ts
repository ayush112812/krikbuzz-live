import { drizzle } from 'drizzle-orm/node-postgres'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  groqProvider,
  meteredModeration,
  moderationPrompt,
  selectedGroq,
} from '../../server/src/groq.js'
import { account, invoke, limits, prepare, reserve } from '../../server/src/inference.js'
import { matchTransaction } from '../../server/src/transaction.js'
import { isolatedMatch } from '../match-fixture.js'

let c: Awaited<ReturnType<typeof isolatedMatch>>
beforeEach(async () => {
  c = await isolatedMatch()
})
afterEach(async () => {
  vi.restoreAllMocks()
  await c.close()
})
const model = 'openai/gpt-oss-20b'
const provider = groqProvider(
  'unused',
  model,
  async () =>
    new Response(
      JSON.stringify({
        model,
        choices: [
          {
            finish_reason: 'stop',
            message: { content: '{"decision":"allow"}', reasoning: 'hidden' },
          },
        ],
        usage: { prompt_tokens: 55, completion_tokens: 20 },
      }),
    ),
)
const signal = new AbortController().signal
it('serializes admission across pools and both features, retaining the full charge for lost replies', async () => {
  const pool = c.connect()
  const db = drizzle(pool)
  try {
    const request = () => prepare(provider, moderationPrompt('hi'))
    const admit = (other = false) =>
      matchTransaction(other ? db : c.db, (tx) => reserve(tx, request(), limits({}, model)))
    const attempts = await Promise.all([admit(), admit(true)])
    expect(attempts.sort()).toEqual([null, 'slots'].sort())
    await pool.query("update ai_requests set started_at=clock_timestamp()-interval '31 seconds'")
    expect(await admit()).toBe('tpm')
    const comment = prepare(provider, { ...moderationPrompt('hi'), feature: 'commentary' })
    expect(await matchTransaction(db, (tx) => reserve(tx, comment, limits({}, model)))).toBeNull()
    const response = await invoke(comment, signal, (x) => x)
    await account(c.db, comment, response)
    expect(response.metrics).toMatchObject({ outcome: 'ok', inputTokens: 55, outputTokens: 20 })
    expect(
      (await pool.query('select reserved,input_tokens from ai_requests order by started_at'))
        .rows[0],
    ).toEqual({ reserved: request().reserved, input_tokens: null })
    const admitSmall = (env: NodeJS.ProcessEnv) =>
      matchTransaction(db, (tx) => reserve(tx, request(), limits(env, model)))
    expect(await admitSmall({ AI_RPD: '4' })).toBe('rpd')
    expect(await admitSmall({ AI_TPD: '5000' })).toBe('tpd')
    expect(await admitSmall({ AI_OPENAI_GPT_OSS_20B_RPM: '4' })).toBe('rpm')
    await pool.query("update ai_requests set started_at=clock_timestamp()-interval '25 hours'")
    expect(await admitSmall({ AI_RPD: '4' })).toBeNull()
  } finally {
    await pool.end()
  }
})
it.each([
  [401, 'credentials'],
  [403, 'credentials'],
  [404, 'configuration'],
  [400, 'configuration'],
  [429, 'rate'],
  [503, 'server'],
] as const)(
  'classifies HTTP %i without leaking provider content and shares cooldowns',
  async (status, kind) => {
    const send = vi.fn(
      async () => new Response('private response', { status, headers: { 'retry-after': '125' } }),
    )
    const log = vi.spyOn(console, 'info').mockImplementation(() => {})
    const classify = meteredModeration(c.db, groqProvider('private key', model, send), {})
    await expect(classify('private chat', signal)).rejects.toMatchObject({ kind })
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/private/)
    await expect(classify('second', signal)).rejects.toThrow('Moderation unavailable')
    expect(send).toHaveBeenCalledTimes(1)
    const [{ outcome, blocked }] = (
      await c.pool.query(
        "select outcome,cooldown>=finished_at+interval '124 seconds' as blocked from ai_requests",
      )
    ).rows
    expect([outcome, blocked]).toEqual([kind, true])
  },
)
it('rejects unknown models and invalid allocations, debits actual usage and respects remaining headers', async () => {
  expect(selectedGroq({ GROQ_API_KEY: 'dummy' }, 'unknown')).toBeUndefined()
  expect(() => limits({ AI_COMMENTARY_PERCENT: '90' }, model)).toThrow()
  const send = async () =>
    new Response(
      JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: '{"decision":"allow"}' } }],
        usage: { prompt_tokens: 11, completion_tokens: 7 },
      }),
      {
        headers: {
          'x-ratelimit-remaining-requests': '0',
          'x-ratelimit-reset-requests': '1h3m1.2s',
        },
      },
    )
  const classifier = meteredModeration(c.db, groqProvider('unused', model, send), {})
  expect(await classifier('hi', signal)).toEqual({ decision: 'allow' })
  const rows = await c.pool.query(
    "select input_tokens,output_tokens,cooldown>now()+interval '1 hour' as blocked from ai_requests",
  )
  expect(rows.rows).toEqual([{ input_tokens: 11, output_tokens: 7, blocked: true }])
})
it.each([
  [400, 'invalid_request_error', 'json_validate_failed', false, false],
  [400, 'invalid_request_error', 'unsupported_model', true, false],
  [403, 'forbidden', 'invalid_key', true, true],
  [429, 'busy', 'rate_limit', true, true],
] as const)(
  'persists the right scopes across a fresh pool for HTTP %i %s %s',
  async (status, type, code, blocked, askBlocked) => {
    const env = { AI_PROFILE: 'continuous', AI_GROQ_DAILY_CENTS: '15' }
    const broken = groqProvider('fixture', model, async () =>
      Response.json(
        { error: { type, code } },
        { status, headers: status === 429 ? { 'Retry-After': '125' } : {} },
      ),
    )
    await expect(meteredModeration(c.db, broken, env)('test', signal)).rejects.toThrow()
    const peer = c.connect()
    try {
      const db = drizzle(peer)
      const admit = (name: string, selected: string, feature: 'summary' | 'ask' | 'commentary') => {
        const call = {
          ...prepare(provider, moderationPrompt('fixture')),
          feature,
          model: selected,
          provider: name,
        }
        return matchTransaction(db, (tx) => reserve(tx, call, limits(env, selected, name)))
      }
      const row = (
        await peer.query(
          "select input_tokens,output_tokens,reserved,cooldown='infinity' as permanent from ai_requests",
        )
      ).rows[0]
      expect(row.input_tokens).toBeNull()
      expect(row.output_tokens).toBeNull()
      expect(row.permanent === true).toBe(blocked && status !== 429)
      expect((await peer.query('select outputs::int as n from ai_totals')).rows[0].n).toBe(
        row.reserved,
      )
      expect(await admit('groq', model, 'summary')).toBe(blocked ? 'cooldown' : null)
      expect(await admit('groq', 'openai/gpt-oss-120b', 'ask')).toBe(askBlocked ? 'cooldown' : null)
      expect(
        await admit('cloudflare', '@cf/ibm-granite/granite-4.0-h-micro', 'commentary'),
      ).toBeNull()
    } finally {
      await peer.end()
    }
  },
)
