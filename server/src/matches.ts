import { matchesResponse, predictionWindow } from '@krikbuzz/shared'
import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { requireUser } from './auth.js'
import { CheckpointError, restoreMatch } from './checkpoint.js'
import { score, scorecard } from './cricket/scorecard.js'
import { readBallBatch, replay } from './replay.js'
import { games, matches } from './schema.js'
import { advanceMatch } from './writer.js'

const cursor = z
  .string()
  .regex(/^[0-9]+$/)
  .transform(Number)
  .pipe(z.int().nonnegative())
  .default(0)
const missing = { error: 'Match not found' }

async function snapshots(db: NodePgDatabase) {
  // Pin both the active game and its small history window across concurrent rollovers.
  return db.transaction(
    async (tx) => {
      const rows = await tx
        .select({ match: matches, active: games })
        .from(matches)
        .innerJoin(
          games,
          and(eq(games.matchId, matches.id), eq(games.gameId, matches.currentGameId)),
        )
        .orderBy(matches.id)
      const result = []
      for (const { match, active } of rows) {
        const { id, title, status, latestSeq, lastBallAt } = match
        const { game } = restoreMatch(match, active)
        const { gameId, current, firstInnings } = game
        const card = scorecard(current)
        const window = predictionWindow({
          status,
          gameId,
          innings: current.innings,
          legalBalls: current.legalBalls,
          overStarted: current.overStarted,
          inningsEnded: !current.crease,
        })
        const since = Math.max(active.startSeq - 1, latestSeq - 24)
        const recentBalls = await readBallBatch(tx, id, since, latestSeq)
        if (recentBalls.some((ball) => ball.gameId !== gameId))
          throw new Error('Invalid game history')
        let previousResult = null
        if (gameId > 1) {
          const [previous] = await tx
            .select({ gameId: games.gameId, result: games.result })
            .from(games)
            .where(and(eq(games.matchId, id), eq(games.gameId, gameId - 1)))
          if (!previous?.result) throw new Error('Missing game result')
          previousResult = previous
        }
        result.push({
          id,
          title,
          status,
          gameId,
          latestSeq,
          ...score(current),
          ...current.crease,
          battingTeam: current.battingTeam,
          bowlingTeam: current.bowlingTeam,
          currentOver: card.currentOver,
          overStarted: current.overStarted,
          freeHit: current.freeHit,
          predictionWindow: window,
          nextOverToPredict: window?.over ?? null,
          lastBallAt: lastBallAt?.toISOString() ?? null,
          scorecard: { innings: firstInnings ? [scorecard(firstInnings), card] : [card] },
          recentBalls,
          previousResult,
        })
      }
      return result
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  )
}

function unavailable(reply: FastifyReply, error: unknown) {
  reply.log.error(
    error instanceof CheckpointError ? 'Match restoration failed' : 'Match service unavailable',
  )
  return reply.code(503).send({ error: 'Match service unavailable' })
}

type MatchRequest = { Params: { id: string }; Querystring: Record<string, unknown> }

export function registerMatches(app: FastifyInstance, db: NodePgDatabase, key: Uint8Array) {
  app.register(async (routes) => {
    routes.addHook('onRequest', async (_request, reply) => {
      reply.header('Cache-Control', 'no-store')
    })
    routes.get('/api/matches', async (_request, reply) => {
      try {
        return matchesResponse.parse({ matches: await snapshots(db) })
      } catch (error) {
        return unavailable(reply, error)
      }
    })
    routes.get<MatchRequest>('/api/matches/:id/balls', async (request, reply) => {
      const since = cursor.safeParse(request.query.since)
      if (!since.success) return reply.code(400).send({ error: 'Invalid delivery cursor' })
      try {
        const history = await replay(db, request.params.id, since.data)
        if (!history) return reply.code(404).send(missing)
        return reply.type('application/json').send(history)
      } catch (error) {
        return unavailable(reply, error)
      }
    })

    // Accept an empty POST even if its Content-Type is application/json.
    // This parser is scoped to match routes and never interprets a client outcome.
    routes.removeAllContentTypeParsers()
    routes.addContentTypeParser('*', { parseAs: 'string' }, (_request, body, done) =>
      done(null, body),
    )
    routes.post<MatchRequest & { Body?: string }>(
      '/api/matches/:id/simulate',
      { onRequest: requireUser(db, key, 'admin'), bodyLimit: 1024 },
      async (request, reply) => {
        if (
          Object.keys(request.query).length ||
          (request.body && !/^\s*\{\s*\}\s*$/.test(request.body))
        )
          return reply.code(400).send({ error: 'Simulation takes no parameters' })
        try {
          const step = await advanceMatch(db, request.params.id, 'manual')
          if (step.kind === 'missing') return reply.code(404).send(missing)
          if (step.kind === 'inactive') return reply.code(409).send({ error: 'Match inactive' })
          if (step.kind !== 'committed') return reply.code(429).send({ error: 'Try again later' })
          return { seq: step.seq }
        } catch (error) {
          return unavailable(reply, error)
        }
      },
    )
  })
}
