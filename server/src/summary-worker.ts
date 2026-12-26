import { isDeepStrictEqual } from 'node:util'
import { inningsState, publicScore } from '@krikbuzz/shared'
import { demoRoster } from './cricket/roster.js'
import { recordDelivery, score, startInnings, type Innings } from './cricket/scorecard.js'
import type { Outcome } from './cricket/delivery.js'
import { and, desc, eq, lte, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { z } from 'zod'
import { fact } from './ask-stats.js'
import {
  account,
  invoke,
  limits,
  logCall,
  prepare,
  reserve,
  setting,
  type Provider,
} from './inference.js'
import { balls, games, inningsSummaries as jobs } from './schema.js'
import { matchTransaction } from './transaction.js'
import { summaryPrompt } from './summary-prompt.js'

const cards = z.object({ firstInnings: inningsState, secondInnings: inningsState.nullable() })
const key = (seq: number) => and(eq(jobs.matchId, 'demo'), eq(jobs.finalSeq, seq))
const now = sql`clock_timestamp()`
export function summarySettings(provider: Provider, env: NodeJS.ProcessEnv = {}) {
  return {
    provider,
    afterSeq: undefined as number | undefined,
    budget: limits(env, provider.model, provider.name),
    timeout: setting(env, 'SUMMARY_TIMEOUT_MS', 10000, 20000),
  }
}
type Settings = ReturnType<typeof summarySettings>

// Terminal positions are ordered by commit, independently of the order in
// which innings finished. Neither the match row nor the ball cursor is touched.
async function terminal(
  tx: NodePgDatabase,
  seq: number,
  value?: ReturnType<ReturnType<typeof summaryPrompt>['validate']>,
) {
  await tx.execute(sql`select pg_advisory_xact_lock(19141,3)`)
  await tx
    .update(jobs)
    .set({
      owner: null,
      status: value ? 'ready' : 'failed',
      ...value,
      position: sql`(select coalesce(max(position),0)+1 from innings_summaries where match_id='demo')`,
    })
    .where(key(seq))
}

// Recover the original scored outcomes, including a chase ending on an
// illegal ball. Reuse the engine to verify individual figures as well as totals.
function verifyCard(card: Innings, rows: (typeof balls.$inferSelect)[]) {
  let replay = startInnings(demoRoster, card.target)
  const projection = fact.strip()
  const facts = rows.map((row) => {
    const b = projection.parse(row)
    const kind = b.extrasType ?? 'bat'
    let outcome: Outcome
    if (b.wicketType === 'runOut')
      outcome = { kind: 'runOut', end: b.dismissedPlayer === b.batter ? 'striker' : 'nonStriker' }
    else if (b.wicketType) outcome = { kind: 'wicket', dismissal: b.wicketType }
    else if (kind === 'bat' || kind === 'noBall') {
      outcome = b.boundaryType
        ? { kind, boundary: b.boundaryType === 'six' ? 6 : 4 }
        : { kind, completedRuns: row.completedRuns }
    } else if (b.boundaryType) outcome = { kind, boundary: 4 }
    else if (kind === 'wide') outcome = { kind: 'wide', completedRuns: row.completedRuns }
    else outcome = { kind, completedRuns: row.completedRuns }
    const step = recordDelivery(replay, outcome, demoRoster)
    replay = step.card
    if (
      !isDeepStrictEqual(
        b,
        projection.parse({ ...step.delivery, seq: b.seq, legalBalls: replay.legalBalls }),
      )
    )
      throw new Error('Invalid delivery attribution')
    return b
  })
  if (
    !isDeepStrictEqual(card, replay) ||
    !isDeepStrictEqual(publicScore.strip().parse(rows.at(-1)?.scoreAfter), score(card))
  )
    throw new Error('Invalid final score')
  return facts
}

export function claimSummary(
  db: NodePgDatabase,
  settings: Settings,
  only?: number,
  history = false,
  expectedFailures?: number,
) {
  const retry = expectedFailures !== undefined
  if (
    retry &&
    (!only ||
      !history ||
      settings.afterSeq === undefined ||
      !Number.isInteger(expectedFailures) ||
      expectedFailures < 1 ||
      expectedFailures > 3)
  )
    throw new Error('Invalid recovery selection')
  return matchTransaction(db, async (tx) => {
    const live = sql`(created_at >= now()-interval '1 hour' and final_seq in
 (select final_seq from innings_summaries where match_id='demo' order by final_seq desc limit 8))`
    if (only !== undefined && settings.afterSeq !== undefined) {
      const eligible = await tx.execute(
        sql`select 1 from ai_activation where feature='summary' and after_seq<${only}`,
      )
      if (!eligible.rowCount || only <= settings.afterSeq) return { kind: 'idle' as const }
    }
    if (history) {
      const lag = await tx.execute(sql`select 1 from balls where match_id='demo'
 and seq>(select greatest(latest_seq-24,coalesce((select after_seq from ai_activation where feature='commentary'),latest_seq)) from matches where id='demo')
 and commentary_status in ('pending','processing') and created_at<now()-interval '3 seconds' limit 1`)
      if (lag.rowCount) return { kind: 'idle' as const }
    }
    const [job] = await tx
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.matchId, 'demo'),
          only === undefined
            ? sql`final_seq>${settings.afterSeq ?? 0} and ${history ? sql`not ${live}` : settings.afterSeq === undefined ? sql`(${live} or status='processing')` : live}`
            : key(only),
          retry
            ? sql`status='failed' and attempts=${expectedFailures} and owner is null and position is not null
            and summary is null and highlights is null and available_at<=now()
            and not exists (select 1 from summary_retry where match_id='demo' and final_seq=${only})`
            : sql`status in ('pending','processing') and available_at<=now()`,
        ),
      )
      .orderBy(history ? jobs.finalSeq : desc(jobs.finalSeq))
      .limit(1)
      .for('update', { skipLocked: true })
    if (!job) return { kind: 'idle' as const }
    const { gameId, innings, finalSeq: seq } = job
    if (!retry && job.attempts >= 3) {
      await terminal(tx, seq)
      return { kind: 'failed' as const }
    }
    const [game] = await tx
      .select()
      .from(games)
      .where(and(eq(games.matchId, 'demo'), eq(games.gameId, gameId)))
    const rows = await tx
      .select()
      .from(balls)
      .where(
        and(
          eq(balls.matchId, 'demo'),
          eq(balls.gameId, gameId),
          eq(balls.innings, innings),
          lte(balls.seq, seq),
        ),
      )
      .orderBy(balls.seq)
      .limit(361)
    let proposal: ReturnType<typeof summaryPrompt>
    try {
      const saved = cards.parse(game!.scorecard)
      const card = innings === 1 ? saved.firstInnings : saved.secondInnings
      const final = rows.at(-1)
      if (
        !card ||
        card.innings !== innings ||
        final?.seq !== seq ||
        !(final.scoreAfter as { inningsEnded: boolean }).inningsEnded ||
        (innings === 2 && (game!.endSeq !== seq || card.target !== saved.firstInnings.runs + 1))
      )
        throw new Error('Invalid boundary')
      if (!isDeepStrictEqual(game!.roster, demoRoster) || (innings === 1 && card.target !== null))
        throw new Error('Wrong game')
      proposal = summaryPrompt(card, verifyCard(card, rows))
    } catch {
      if (retry) return { kind: 'ineligible' as const }
      await terminal(tx, seq)
      return { kind: 'failed' as const }
    }
    const call = prepare(settings.provider, proposal.prompt)
    const denied = await reserve(tx, call, settings.budget, history)
    if (denied) {
      if (retry) return { kind: 'limited' as const, denied }
      await tx
        .update(jobs)
        .set({ owner: null, status: 'pending', availableAt: sql`now()+interval '1 minute'` })
        .where(key(seq))
      return { kind: 'limited' as const, denied }
    }
    // Reserve first. A denied request consumes neither the one-shot approval
    // nor another attempt. Keep the original failure visible during inference.
    if (retry)
      await tx.execute(sql`insert into summary_retry(match_id,final_seq,previous_attempts,previous_position,request_id)
      values('demo',${seq},${job.attempts},${job.position},${call.id})`)
    const attempt = job.attempts + 1
    await tx
      .update(jobs)
      .set({
        status: retry ? 'failed' : 'processing',
        attempts: attempt,
        owner: call.id,
        availableAt: sql`clock_timestamp()+interval '30 seconds'`,
      })
      .where(key(seq))
    return { kind: 'claimed' as const, seq, retry, attempt, call, validate: proposal.validate }
  })
}

type Claim = Extract<Awaited<ReturnType<typeof claimSummary>>, { kind: 'claimed' }>
export async function finishSummary(db: NodePgDatabase, job: Claim, signal: AbortSignal) {
  const response = await invoke(job.call, signal, job.validate)
  logCall(job.call, response)
  return matchTransaction(db, async (tx) => {
    const { seq, call, attempt } = job
    // A late reply still costs tokens but has no authority to publish.
    const [reservation] = await tx
      .execute(
        sql`select id from ai_requests where id=${call.id} and finished_at is null for update`,
      )
      .then((r) => r.rows)
    if (!reservation) return 'stale'
    await account(tx, call, response)
    const [active] = await tx
      .select()
      .from(jobs)
      .where(and(key(seq), eq(jobs.owner, call.id), sql`available_at>${now}`))
      .for('update')
    if (!active) return 'stale'
    const { result } = response
    if (result.ok) {
      await terminal(tx, seq, result.value)
      return 'ready'
    }
    if (job.retry) {
      await tx.update(jobs).set({ owner: null }).where(key(seq))
      return 'failed'
    }
    if (result.error.permanent || attempt >= 3) {
      await terminal(tx, seq)
      return 'failed'
    }
    const wait = Math.max(response.waitMs, 10000 * attempt ** 2 + Math.round(Math.random() * 2000))
    await tx
      .update(jobs)
      .set({
        owner: null,
        status: 'pending',
        availableAt: sql`clock_timestamp()+${wait}*interval '1 millisecond'`,
      })
      .where(key(seq))
    return 'delayed'
  })
}
export async function runSummary(
  db: NodePgDatabase,
  settings: Settings,
  stop: AbortSignal,
  only?: number,
  expectedFailures?: number,
) {
  stop.throwIfAborted()
  let job = await claimSummary(
    db,
    settings,
    only,
    only !== undefined && settings.afterSeq !== undefined,
    expectedFailures,
  )
  if (only === undefined && job.kind === 'idle' && settings.afterSeq !== undefined)
    job = await claimSummary(db, settings, only, true)
  return job.kind === 'claimed'
    ? finishSummary(db, job, AbortSignal.any([stop, AbortSignal.timeout(settings.timeout)]))
    : job.kind
}
