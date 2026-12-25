import { liveScoreFromSnapshot } from '@krikbuzz/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { CheckpointError, matchColumns, restoreMatch } from './checkpoint.js'
import { nextGame, playDelivery, type Game } from './cricket/game.js'
import { generateDelivery, seedGenerator } from './cricket/generator.js'
import { activeScore } from './public-score.js'
import { settlePredictions } from './predictions.js'
import { balls, games, inningsSummaries, matches } from './schema.js'
import { matchTransaction } from './transaction.js'

export const intervalMs = 2500
const manualCooldownMs = 1000

type Advance =
  | { kind: 'missing' | 'inactive' | 'throttled' }
  | { kind: 'waiting'; waitMs: number }
  | {
      kind: 'committed'
      seq: number
      at: Date
      delayMs: number
      waitMs: number
      lockReadMs?: number
      timing?: ReturnType<typeof stages>
    }

function stages() {
  return {
    clockRead: 0,
    commitStart: 0,
    acquireMs: 0,
    transactionMs: 0,
    commitMs: 0,
    restoreMs: 0,
    calculationMs: 0,
    lockMs: 0,
  }
}

function resultLabel(result: Game['result']) {
  if (!result) return null
  if (result.by === 'tie') return 'Tie'
  const unit = result.margin === 1 ? result.by.slice(0, -1) : result.by
  return result.winner + ' won by ' + result.margin + ' ' + unit
}

// Only isolated tests supply a clock. Both production callers use PostgreSQL time after locking.
export async function advanceMatch(
  db: NodePgDatabase,
  id: string,
  mode: 'auto' | 'manual',
  now?: Date,
): Promise<Advance> {
  const timing = stages()
  return matchTransaction(
    db,
    async (tx): Promise<Advance> => {
      const matchKey = eq(matches.id, id)
      const lockStart = performance.now()
      const [match] = await tx.select().from(matches).where(matchKey).for('update')
      timing.lockMs = performance.now() - lockStart
      const lockReadMs = performance.now() - lockStart
      if (!match) return { kind: 'missing' }
      if (match.status !== 'live') return { kind: 'inactive' }

      // A competing writer may have changed both the current game and the due time while we waited.
      const gameKey = and(eq(games.matchId, id), eq(games.gameId, match.currentGameId))
      timing.clockRead = performance.now()
      const [locked] = await tx
        .select({
          stored: games,
          time: sql<number>`floor(extract(epoch from clock_timestamp()) * 1000)`.mapWith(Number),
        })
        .from(games)
        .where(gameKey)
      if (!locked) throw new CheckpointError()
      const at = now ?? new Date(locked.time)
      const delayMs = at.getTime() - match.nextDueAt.getTime()
      if (mode === 'auto' && delayMs < 0) return { kind: 'waiting', waitMs: -delayMs }
      if (
        mode === 'manual' &&
        match.lastBallAt &&
        at.getTime() - match.lastBallAt.getTime() < manualCooldownMs
      )
        return { kind: 'throttled' }

      const restoring = performance.now()
      const { game, seed, generator } = restoreMatch(match, locked.stored)
      const calculating = performance.now()
      timing.restoreMs = calculating - restoring
      const generated = generateDelivery(game.current, generator)
      const { state, delivery, overEnded, inningsEnded } = playDelivery(
        game,
        game.current.innings,
        generated.outcome,
      )
      const active = state.result ? nextGame(state) : state
      const activeSeed = state.result ? (seed + 1) >>> 0 : seed
      const rng = state.result ? seedGenerator(activeSeed) : generated.state

      // Stay on the original beat for small delays. A restart or a manual ball establishes a new beat.
      const waitMs = mode === 'auto' && delayMs <= 500 ? intervalMs - delayMs : intervalMs
      timing.calculationMs = performance.now() - calculating
      const [counter] = await tx
        .update(matches)
        .set({
          ...matchColumns(active, activeSeed, rng),
          latestSeq: sql`${matches.latestSeq} + 1`,
          lastBallAt: at,
          updatedAt: at,
          nextDueAt: new Date(at.getTime() + waitMs),
        })
        .where(matchKey)
        .returning({ seq: matches.latestSeq })
      if (!counter) throw new CheckpointError()
      const { seq } = counter

      // The last ball always belongs to the delivering game, even when the row above points ahead.
      const result = resultLabel(state.result)
      const {
        score,
        delivery: attempt,
        freeHit,
        dismissedEnd,
        bowlerRuns,
        bowlerWicket,
        boundaryAllowance,
        ...facts
      } = delivery
      await tx.insert(balls).values({
        ...facts,
        matchId: id,
        seq,
        legalBalls: score.legalBalls,
        createdAt: at,
        scoreAfter: {
          ...score,
          delivery: attempt,
          freeHit,
          dismissedEnd,
          bowlerRuns,
          bowlerWicket,
          boundaryAllowance,
          overEnded,
          inningsEnded,
          gameEnded: state.result !== null,
          result,
          after: liveScoreFromSnapshot(activeScore(active, match.status)),
        },
      })

      if (overEnded || inningsEnded) await settlePredictions(tx, id, delivery, inningsEnded, at)

      const first = state.firstInnings ?? state.current
      const second = state.firstInnings ? state.current : null
      await tx
        .update(games)
        .set({
          firstRuns: first.runs,
          firstWickets: first.wickets,
          secondRuns: second?.runs ?? 0,
          secondWickets: second?.wickets ?? 0,
          ...(inningsEnded && {
            scorecard: { firstInnings: first, secondInnings: state.result ? second : null },
          }),
          ...(state.result && { endSeq: seq, endedAt: at, result }),
        })
        .where(gameKey)

      if (inningsEnded) {
        await tx
          .insert(inningsSummaries)
          .values({ matchId: id, gameId: game.gameId, innings: delivery.innings, finalSeq: seq })
      }
      if (state.result) {
        await tx.insert(games).values({
          matchId: id,
          gameId: active.gameId,
          roster: active.roster,
          startSeq: seq + 1,
          startedAt: at,
        })
      }
      // PostgreSQL delivers this wake-up only on commit. The row remains unpublished
      // until a durable outbox publisher succeeds on the distributed transport.
      await tx.execute(sql`select pg_notify('krikbuzz_balls',
      json_build_object('schema', current_schema(), 'matchId', ${id}::text, 'seq', ${seq}::int)::text)`)
      return { kind: 'committed', seq, at, delayMs, waitMs, lockReadMs, timing }
    },
    undefined,
    timing,
    mode === 'auto',
  )
}
