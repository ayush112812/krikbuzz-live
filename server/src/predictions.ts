import {
  buckets,
  bucketForRuns,
  leaderboardResponse,
  prediction,
  predictionPoints,
  predictionRequest,
  predictionWindow,
  type PredictionRequest,
} from '@krikbuzz/shared'
import { and, eq, gt, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { requireUser } from './auth.js'
import { balls, matches, predictions } from './schema.js'
import { matchTransaction } from './transaction.js'

export async function submitPrediction(
  db: NodePgDatabase,
  matchId: string,
  userId: string,
  pick: PredictionRequest,
  expectedGame?: number,
) {
  return matchTransaction(db, async (tx) => {
    const fields = {
      gameId: matches.currentGameId,
      status: matches.status,
      innings: matches.innings,
      legalBalls: matches.legalBalls,
      overStarted: matches.overStarted,
      wickets: matches.wickets,
      runs: matches.runs,
      target: matches.target,
    }
    // A committed pick cannot be replaced. Reject repeats from one consistent
    // snapshot without making every repeat queue ahead of the delivery writer.
    const [existing] = await tx
      .select(fields)
      .from(matches)
      .innerJoin(
        predictions,
        and(
          eq(predictions.matchId, matches.id),
          eq(predictions.gameId, matches.currentGameId),
          eq(predictions.userId, userId),
          eq(predictions.innings, pick.innings),
          eq(predictions.over, pick.over),
        ),
      )
      .where(eq(matches.id, matchId))
    // Only a locked, fresh read can admit a pick. READ COMMITTED sees a tick
    // that won the lock, and the unique constraint handles concurrent picks.
    const state =
      existing ??
      (await tx.select(fields).from(matches).where(eq(matches.id, matchId)).for('update'))[0]
    if (!state) return 'missing'
    const { innings, gameId, target } = state
    if (innings !== 1 && innings !== 2) throw new Error('Invalid match innings')
    const window = predictionWindow({
      ...state,
      innings,
      inningsEnded: state.wickets >= 10 || (target !== null && state.runs >= target),
    })
    if (
      !window ||
      window.innings !== pick.innings ||
      window.over !== pick.over ||
      (expectedGame !== undefined && expectedGame !== gameId)
    )
      return 'closed'
    if (existing) return 'duplicate'

    const [created] = await tx
      .insert(predictions)
      .values({ ...pick, matchId, gameId, userId })
      .onConflictDoNothing()
      .returning()
    return created ? prediction.strip().parse(created) : 'duplicate'
  })
}

type Position = { gameId: number; innings: number; over: number }

// Run after inserting the closing delivery, on the writer's own connection.
export async function settlePredictions(
  tx: NodePgDatabase,
  matchId: string,
  { gameId, innings, over }: Position,
  inningsEnded: boolean,
  settledAt: Date,
) {
  const [total] = await tx
    .select({ runs: sql<number>`sum(${balls.totalRuns})::int` })
    .from(balls)
    .where(
      and(
        eq(balls.matchId, matchId),
        eq(balls.gameId, gameId),
        eq(balls.innings, innings),
        eq(balls.over, over),
      ),
    )
  const actualRuns = total!.runs
  const actualBucket = bucketForRuns(actualRuns)
  const pending = and(
    eq(predictions.matchId, matchId),
    eq(predictions.gameId, gameId),
    eq(predictions.innings, innings),
    eq(predictions.status, 'pending'),
  )
  const awards = buckets.map(
    (bucket) => sql`when ${bucket} then ${predictionPoints(bucket, actualBucket)}::int`,
  )
  await tx
    .update(predictions)
    .set({
      status: 'scored',
      actualRuns,
      actualBucket,
      settledAt,
      points: sql`case ${predictions.bucket} ${sql.join(awards, sql` `)} end`,
    })
    .where(and(pending, eq(predictions.over, over)))
  if (inningsEnded) {
    await tx
      .update(predictions)
      .set({ status: 'void', settledAt })
      .where(and(pending, gt(predictions.over, over)))
  }
}

// One statement pins the active game, ranks and optional private receipts to the same commit.
// Only the verified owner can read their picks, including a final result just after rollover.
export async function readLeaderboard(db: NodePgDatabase, id: string, userId?: string) {
  const mine = userId
    ? sql`, array(
    select row_to_json(pick) from (
      select game_id as "gameId", innings, over_number as "over", bucket, status,
             actual_runs as "actualRuns", actual_bucket as "actualBucket", points
      from predictions
      where match_id = m.id and user_id = ${userId}
        and game_id between m.current_game_id - 1 and m.current_game_id
      order by game_id desc, innings desc, over_number desc limit 4
    ) pick
  ) as predictions`
    : sql``
  const { rows } = await db.execute(sql`
    select m.current_game_id as "gameId", m.latest_seq as through, array(
      select row_to_json(entry) from (
        select rank() over (order by sum(p.points) desc) as rank,
               p.user_id as "userId", u.name, sum(p.points)::int as points
        from predictions p join users u on u.id = p.user_id
        where p.match_id = m.id and p.game_id = m.current_game_id and p.status = 'scored'
        group by p.user_id, u.name
        order by sum(p.points) desc, p.user_id
      ) entry
    ) as leaderboard ${mine}
    from matches m where m.id = ${id}
  `)
  return rows[0] && leaderboardResponse.parse(rows[0])
}

const gameHeader = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number)
  .pipe(z.int().positive())
  .optional()
const missing = { error: 'Match not found' }
const unavailable = { error: 'Predictions unavailable' }
type Route = { Params: { id: string } }

export function registerPredictions(app: FastifyInstance, db: NodePgDatabase, key: Uint8Array) {
  const authenticate = requireUser(db, key)
  app.register(async (routes) => {
    routes.addHook('onRequest', async (_request, reply) => {
      reply.header('Cache-Control', 'no-store')
    })
    routes.post<Route>(
      '/api/matches/:id/predictions',
      { onRequest: authenticate, bodyLimit: 1024 },
      async (request, reply) => {
        const pick = predictionRequest.safeParse(request.body)
        const game = gameHeader.safeParse(request.headers['x-game-id'])
        if (!pick.success || !game.success)
          return reply.code(400).send({ error: 'Invalid prediction' })
        try {
          const result = await submitPrediction(
            db,
            request.params.id,
            request.user!.id,
            pick.data,
            game.data,
          )
          if (result === 'missing') return reply.code(404).send(missing)
          if (result === 'closed')
            return reply.code(409).send({ error: 'Prediction window closed' })
          if (result === 'duplicate') return reply.code(409).send({ error: 'Already predicted' })
          return reply.code(201).send(result)
        } catch {
          return reply.code(503).send(unavailable)
        }
      },
    )
    routes.get<Route>(
      '/api/matches/:id/leaderboard',
      {
        onRequest: async (request, reply) => {
          if (request.headers.authorization !== undefined) return authenticate(request, reply)
        },
      },
      async (request, reply) => {
        try {
          const board = await readLeaderboard(db, request.params.id, request.user?.id)
          return board ?? reply.code(404).send(missing)
        } catch {
          return reply.code(503).send(unavailable)
        }
      },
    )
  })
}
