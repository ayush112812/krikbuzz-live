import { askRequest, askResponse } from '@krikbuzz/shared'
import { and, eq, gte, lte } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { FastifyInstance } from 'fastify'
import { activation } from './activation.js'
import { requireUser } from './auth.js'
import { restoreMatch } from './checkpoint.js'
import { selectedGroq } from './groq.js'
import {
  account,
  invoke,
  limits,
  logCall,
  prepare,
  ProviderError,
  reserve,
  setting,
  type Provider,
} from './inference.js'
import { slidingWindow } from './limit.js'
import { balls, games, matches } from './schema.js'
import type { Storage } from './storage.js'
import { matchTransaction } from './transaction.js'
import { askPrompt, plan, references, type References } from './ask-plan.js'
import { checkPlan } from './ask-check.js'
import { answer, fact, type Fact, type Snapshot } from './ask-stats.js'

export function askSettings(provider: Provider, env: NodeJS.ProcessEnv = {}) {
  return {
    provider,
    budget: limits(env, provider.model, provider.name),
    timeoutMs: setting(env, 'ASK_TIMEOUT_MS', 5000, 10000),
    maxTokens: setting(env, 'ASK_MAX_TOKENS', 512, 1024),
  }
}
type Settings = ReturnType<typeof askSettings>
export function configuredAsk(env: NodeJS.ProcessEnv) {
  if ((env.NODE_ENV === 'production' && !activation(env)) || env.ASK_PROVIDER !== 'groq') return
  const provider = selectedGroq(env, env.ASK_MODEL?.trim() || 'openai/gpt-oss-120b')
  if (provider) return askSettings(provider, env)
  if (env.NODE_ENV === 'production') throw new Error('Invalid Ask configuration')
}

// A single statement sees one committed version of the checkpoint and its game.
// restoreMatch checks the stored roster, both scorecards and the sequence range.
export async function capture(db: NodePgDatabase, matchId: string): Promise<Snapshot | undefined> {
  const [row] = await db
    .select({ match: matches, active: games })
    .from(matches)
    .innerJoin(games, and(eq(games.matchId, matches.id), eq(games.gameId, matches.currentGameId)))
    .where(eq(matches.id, matchId))
  if (!row) return
  const { game } = restoreMatch(row.match, row.active)
  return {
    matchId,
    asOfSeq: row.match.latestSeq,
    startSeq: row.active.startSeq,
    status: row.match.status,
    game,
  }
}

export async function history(db: NodePgDatabase, s: Snapshot): Promise<Fact[]> {
  // One immutable, bounded game projection. Never re-read matches after inference.
  const rows = await db
    .select({
      seq: balls.seq,
      innings: balls.innings,
      over: balls.over,
      legalBalls: balls.legalBalls,
      batter: balls.batter,
      nonStriker: balls.nonStriker,
      bowler: balls.bowler,
      runsBat: balls.runsBat,
      totalRuns: balls.totalRuns,
      isLegal: balls.isLegal,
      boundaryType: balls.boundaryType,
      extrasType: balls.extrasType,
      extrasRuns: balls.extrasRuns,
      wicketType: balls.wicketType,
      dismissedPlayer: balls.dismissedPlayer,
    })
    .from(balls)
    .where(
      and(
        eq(balls.matchId, s.matchId),
        eq(balls.gameId, s.game.gameId),
        gte(balls.seq, s.startSeq),
        lte(balls.seq, s.asOfSeq),
      ),
    )
    .orderBy(balls.seq)
  if (rows.length !== s.asOfSeq - s.startSeq + 1 || rows.some((b, i) => b.seq !== s.startSeq + i))
    throw new Error('Incomplete game history')
  return rows.map((b) => fact.parse(b))
}

export class BudgetError extends Error {}
export async function requestPlan(
  db: NodePgDatabase,
  settings: Settings,
  question: string,
  r: References,
  caller: AbortSignal,
  maxReservation = Infinity,
) {
  const { provider, budget, maxTokens, timeoutMs } = settings
  const call = prepare(provider, askPrompt(question, r.mentions, r.sides, maxTokens))
  if (call.reserved > maxReservation) throw new BudgetError('reservation')
  caller.throwIfAborted()
  const denied = await matchTransaction(db, (tx) => reserve(tx, call, budget))
  if (denied) throw new BudgetError(denied)
  const signal = AbortSignal.any([caller, AbortSignal.timeout(timeoutMs)])
  const response = await invoke(call, signal, (value) => plan.parse(value))
  await account(db, call, response)
  logCall(call, response)
  if (!response.result.ok) throw response.result.error
  return response.result.value
}

export function registerAsk(
  app: FastifyInstance,
  db: NodePgDatabase,
  key: Uint8Array,
  transport: Storage['transport'] | undefined,
  settings?: Settings,
) {
  const limit =
    transport && slidingWindow(transport.commands, transport.namespace, key, 'ask', 5, 60000)
  const network =
    transport &&
    settings?.budget.features &&
    slidingWindow(transport.commands, transport.namespace, key, 'ask-network', 30, 60000)
  const auth = requireUser(db, key)
  const stopping = new AbortController()
  app.addHook('preClose', async () => stopping.abort())
  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/ask',
    {
      bodyLimit: 2048,
      onRequest: async (req, reply) => {
        reply.header('Cache-Control', 'no-store')
        if (req.headers.authorization !== undefined) return auth(req, reply)
      },
    },
    async (req, reply) => {
      const input = askRequest.safeParse(req.body)
      const { id } = req.params
      if (
        !input.success ||
        !/^[a-zA-Z0-9_-]{1,64}$/.test(id) ||
        Object.keys(req.query as object).length
      )
        return reply.code(400).send({ error: 'Enter a single match question.' })
      const { question } = input.data
      const disconnected = new AbortController()
      const close = () => disconnected.abort()
      reply.raw.once('close', close)
      if (reply.raw.destroyed) close()
      const caller = AbortSignal.any([stopping.signal, disconnected.signal])
      try {
        if (!limit) throw new Error('Limiter unavailable')
        const wait =
          network && req.user
            ? (await limit('user:' + req.user.id)) || (await network(req.ip))
            : await limit(req.ip)
        if (wait)
          return reply
            .header('Retry-After', wait)
            .code(429)
            .send({ error: 'Question limit reached.' })
        const s = await capture(db, id)
        if (!s) return reply.code(404).send({ error: 'Match not found' })
        const refs = references(question, s.game)
        if ('status' in refs) return askResponse.parse(answer(s, [], refs))
        if (!settings)
          return reply
            .code(503)
            .send({ code: 'ASK_DISABLED', error: 'Ask the Match is not configured.' })
        const proposal = await requestPlan(db, settings, question, refs, caller)
        caller.throwIfAborted()
        const checked = checkPlan(proposal, refs, s.game)
        const rows = Array.isArray(checked) ? await history(db, s) : []
        return askResponse.parse(answer(s, rows, checked, refs))
      } catch (error) {
        if (error instanceof ProviderError && error.kind === 'invalid')
          reply.header('X-Ask-Error', 'invalid-plan')
        if (error instanceof BudgetError && error.message !== 'cooldown')
          return reply.code(503).send({
            code: 'ASK_CAPACITY',
            error: 'Ask capacity unavailable. Check the shared inference budget.',
          })
        return reply.code(503).send({ error: 'Ask temporarily unavailable. Please retry.' })
      } finally {
        reply.raw.off('close', close)
      }
    },
  )
}
