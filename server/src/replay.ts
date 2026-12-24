import type { RecentBalls } from './cache.js'
import { Readable } from 'node:stream'
import { deliveryDetails, publicBall, publicScore, type PublicBall } from '@krikbuzz/shared'
import { and, asc, eq, gt, lte } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { z } from 'zod'
import { balls, matches } from './schema.js'

const batchSize = 500
const scoreFields = publicScore.strip()
const ballFields = publicBall.strip()

export const cursor = z
  .string()
  .regex(/^[0-9]+$/)
  .transform(Number)
  .pipe(z.int().nonnegative())
  .default(0)

// The two projections allowlist the wire fields, including nested score JSON.
// Enrichment comes from the current row, never from the stored scoring facts.
export function serializeDelivery(row: typeof balls.$inferSelect): PublicBall {
  const score = scoreFields.parse(row.scoreAfter)
  return ballFields.parse({
    ...row,
    ...deliveryDetails.parse(row.scoreAfter),
    type: 'ball',
    score,
    overs: score.overs,
    createdAt: row.createdAt.toISOString(),
  })
}

export async function readBallBatch(
  db: NodePgDatabase,
  id: string,
  since: number,
  through: number,
) {
  if (since >= through) return []
  const rows = await db
    .select()
    .from(balls)
    .where(and(eq(balls.matchId, id), gt(balls.seq, since), lte(balls.seq, through)))
    .orderBy(asc(balls.seq))
    .limit(batchSize)
  if (
    rows.length !== Math.min(through - since, batchSize) ||
    rows.some((row, index) => row.seq !== since + index + 1)
  )
    throw new Error('Incomplete match history')
  return rows.map(serializeDelivery)
}

export async function highWater(db: NodePgDatabase, id: string) {
  const [match] = await db
    .select({ latestSeq: matches.latestSeq })
    .from(matches)
    .where(eq(matches.id, id))
  return match?.latestSeq
}

export async function replay(db: NodePgDatabase, id: string, since: number, cache?: RecentBalls) {
  const through = await highWater(db, id)
  if (through === undefined) return null
  let page =
    (await cache?.read(db, id, since, through)) ?? (await readBallBatch(db, id, since, through))
  if (since + page.length >= through) return { balls: page }

  // Fastify pipes this stream and destroys it on disconnect. Each bounded
  // query releases its pool connection before any bytes wait for a reader.
  async function* chunks(through: number) {
    let cursor = since
    while (cursor < through) {
      const prefix = cursor === since ? '{"balls":[' : ','
      cursor += page.length
      yield prefix + page.map((ball) => JSON.stringify(ball)).join(',')
      if (cursor < through) {
        try {
          page = await readBallBatch(db, id, cursor, through)
        } catch {
          // After headers, terminate the stream rather than closing a truncated array.
          throw new Error('Match history interrupted')
        }
      }
    }
    yield ']}'
  }
  return Readable.from(chunks(through), { objectMode: false, highWaterMark: 1 })
}
