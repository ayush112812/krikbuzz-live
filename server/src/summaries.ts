import { inningsSummary, publicScore } from '@krikbuzz/shared'
import { and, asc, desc, eq, gt, lt, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { balls, inningsSummaries as jobs } from './schema.js'
import { highWater } from './replay.js'

export async function summaries(
  db: NodePgDatabase,
  id: string,
  before?: number,
  position?: number,
) {
  const rows = await db
    .select({
      job: jobs,
      score: balls.scoreAfter,
      delayed: sql<boolean>`(${jobs.status}='pending' and ${jobs.availableAt}>now()) or ${jobs.createdAt}<now()-interval '2 minutes'`,
    })
    .from(jobs)
    .innerJoin(
      balls,
      and(
        eq(jobs.matchId, balls.matchId),
        eq(jobs.finalSeq, balls.seq),
        eq(jobs.gameId, balls.gameId),
        eq(jobs.innings, balls.innings),
      ),
    )
    .where(
      and(
        eq(jobs.matchId, id),
        before ? lt(jobs.finalSeq, before) : undefined,
        position === undefined ? undefined : gt(jobs.position, position),
      ),
    )
    .orderBy(position === undefined ? desc(jobs.finalSeq) : asc(jobs.position))
    .limit(8)
  return rows.map(({ job, score, delayed }) => {
    const { runs, wickets, overs } = publicScore.strip().parse(score)
    const { matchId, gameId, innings, finalSeq, summary, highlights, status } = job
    const event = inningsSummary.parse({
      type: 'innings_summary',
      matchId,
      gameId,
      innings,
      finalSeq,
      summary,
      highlights,
      battingTeam: innings === 1 ? 'Coast' : 'Hills',
      runs,
      wickets,
      overs,
      status: status === 'ready' || status === 'failed' ? status : delayed ? 'delayed' : 'pending',
    })
    return { event, position: job.position }
  })
}
// A correction moves a failed job to a new commit position. Only skip an
// old slot if a durable retry AND a later successful publication prove it.
export async function correctedFailures(
  db: NodePgDatabase,
  id: string,
  after: number,
  before: number,
) {
  if (before <= after + 1) return false
  const result = await db.execute(sql`select r.previous_position from summary_retry r
    join innings_summaries s using(match_id,final_seq)
    where r.match_id=${id} and r.previous_position>${after} and r.previous_position<${before}
    and s.status='ready' and s.position>r.previous_position`)
  return result.rowCount === before - after - 1
}

const query = z.strictObject({
  before: z
    .string()
    .regex(/^[1-9]\d{0,9}$/)
    .transform(Number)
    .pipe(z.int().max(2147483647))
    .optional(),
})
export function registerSummaries(app: FastifyInstance, db: NodePgDatabase) {
  app.get<{ Params: { id: string } }>('/api/matches/:id/summaries', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const { id } = req.params
    const q = query.safeParse(req.query)
    if (!q.success || !/^[a-zA-Z0-9_-]{1,64}$/.test(id))
      return reply.code(400).send({ error: 'Invalid summary request' })
    if ((await highWater(db, id)) === undefined)
      return reply.code(404).send({ error: 'Match not found' })
    return { summaries: (await summaries(db, id, q.data.before)).map((x) => x.event) }
  })
}
