import { commentaryEvent } from '@krikbuzz/shared'
import { and, eq, gt, inArray, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { balls, commentaryEvents as events } from './schema.js'

const fields = {
  matchId: balls.matchId,
  seq: balls.seq,
  commentary: balls.commentary,
  commentaryStatus: balls.commentaryStatus,
}
export async function commentaryPage(db: NodePgDatabase, id: string, since: number) {
  const page = await db
    .select({
      ...fields,
      next: events.position,
      commentary: sql<
        string | null
      >`case when ${events.failed} then null else ${balls.commentary} end`,
      commentaryStatus: sql<string>`case when ${events.failed} then 'failed' else ${balls.commentaryStatus} end`,
    })
    .from(events)
    .innerJoin(balls, and(eq(balls.matchId, events.matchId), eq(balls.seq, events.seq)))
    .where(and(eq(events.matchId, id), gt(events.position, since)))
    .orderBy(events.position)
    .limit(64)
  return page.map(({ next, ...row }) => ({
    next,
    event: commentaryEvent.parse({ type: 'commentary', ...row }),
  }))
}

export async function visibleLines(db: NodePgDatabase, id: string, seqs: number[]) {
  const rows = await db
    .select(fields)
    .from(balls)
    .where(
      and(
        eq(balls.matchId, id),
        inArray(balls.seq, seqs),
        inArray(balls.commentaryStatus, ['ready', 'failed']),
      ),
    )
  return rows.map((row) => commentaryEvent.parse({ type: 'commentary', ...row }))
}
