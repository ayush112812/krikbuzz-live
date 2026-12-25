import { setTimeout as sleep } from 'node:timers/promises'
import { and, desc, eq, sql, type SQL } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { RecentBalls } from './cache.js'
import { cloudflare, granite } from './cloudflare.js'
import { serverKey, activation } from './activation.js'
import { markProgress } from './progress.js'
import { commentaryPrompt, compactCommentary } from './commentary-prompt.js'
import { selectedGroq } from './groq.js'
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
import { serializeDelivery } from './replay.js'
import { balls, commentaryEvents } from './schema.js'
import { matchTransaction } from './transaction.js'

export function workerSettings(provider: Provider, env: NodeJS.ProcessEnv = {}) {
  return {
    provider,
    compact: provider.name === 'cloudflare' || env.COMMENTARY_COMPACT === 'yes',
    afterSeq: undefined as number | undefined,
    budget: limits(env, provider.model, provider.name),
    timeoutMs: setting(env, 'COMMENTARY_TIMEOUT_MS', 8000, 20000),
    maxTokens: setting(env, 'COMMENTARY_MAX_TOKENS', 256, 1024),
    concurrency: setting(env, 'COMMENTARY_CONCURRENCY', 1, 8),
  }
}
export function configuredWorker(env: NodeJS.ProcessEnv) {
  if (env.AI_ENABLED !== 'true' || env.COMMENTARY_OPT_IN !== 'yes') return
  if (env.NODE_ENV === 'production' && !activation(env))
    throw new Error('Missing spending approval')
  const provider =
    env.COMMENTARY_PROVIDER === 'cloudflare' && env.COMMENTARY_MODEL === granite
      ? cloudflare(env.CLOUDFLARE_ACCOUNT_ID ?? '', serverKey(env, 'CLOUDFLARE_API_TOKEN') ?? '')
      : env.COMMENTARY_PROVIDER === 'groq' && selectedGroq(env, env.COMMENTARY_MODEL)
  if (!provider) throw new Error('Invalid commentary configuration')
  return workerSettings(provider, env)
}
type Settings = ReturnType<typeof workerSettings>
const lease = sql`interval '30 seconds'`
const attemptLimit = sql<number>`coalesce(
 (select previous_attempts+1 from commentary_retry where seq=balls.seq),3)`
const clock = (now?: Date) =>
  now ? sql`${now.toISOString()}::timestamptz` : sql`clock_timestamp()`
const key = (seq: number) => and(eq(balls.matchId, 'demo'), eq(balls.seq, seq))
const released = { commentaryClaimId: null, commentaryClaimedAt: null }

// Never allocate an event position ahead of an uncommitted predecessor.
// This lock is independent of scoring and of the admission lock.
async function record(tx: NodePgDatabase, seq: number, failed: boolean) {
  await tx.execute(sql`select pg_advisory_xact_lock(19141,2)`)
  await tx
    .insert(commentaryEvents)
    .values({
      matchId: 'demo',
      seq,
      failed,
      position: sql`(
    select coalesce(max(position),0)+1 from commentary_events where match_id='demo'
  )`,
    })
    .onConflictDoNothing({
      target: [commentaryEvents.matchId, commentaryEvents.seq, commentaryEvents.failed],
    })
}

async function repair(tx: NodePgDatabase, now: SQL, only?: number) {
  const [lost] = await tx
    .select({ seq: balls.seq, attempt: balls.commentaryAttempts, attemptLimit })
    .from(balls)
    .where(
      and(
        only === undefined ? undefined : key(only),
        sql`match_id='demo' and commentary_status='processing' and commentary_claimed_at <= ${now}-${lease}`,
      ),
    )
    .orderBy(balls.commentaryClaimedAt)
    .limit(1)
    .for('update', { skipLocked: true })
  if (!lost) return
  const failed = lost.attempt >= lost.attemptLimit
  const [row] = await tx
    .update(balls)
    .set({ ...released, commentaryStatus: failed ? 'failed' : 'pending' })
    .where(key(lost.seq))
    .returning()
  if (row && failed) {
    await record(tx, row.seq, true)
    return serializeDelivery(row)
  }
}

export function claim(
  db: NodePgDatabase,
  settings: Settings,
  only?: number,
  at?: Date,
  history = false,
) {
  return matchTransaction(db, async (tx) => {
    const now = clock(at)
    const failed = await repair(tx, now, only)
    if (failed) return { kind: 'expired' as const, ball: failed }
    const live = sql`(seq > (select latest_seq-24 from matches where id='demo')
        and created_at >= ${now}-interval '120 seconds')`
    const boundary = settings.afterSeq ?? 0
    if (history) {
      // A backed-up live lane takes precedence even if its oldest job is in backoff.
      const lag =
        await tx.execute(sql`select 1 from balls where match_id='demo' and seq>${boundary} and seq<>${only ?? 0} and ${live}
 and (commentary_status='pending' or (commentary_status='processing' and commentary_claimed_at<${now}-interval '3 seconds')) limit 1`)
      if (lag.rowCount) return { kind: 'idle' as const }
    }
    const scope =
      only !== undefined ? key(only) : sql`seq>${boundary} and ${history ? sql`not ${live}` : live}`
    const [candidate] = await tx
      .select({ row: balls, attemptLimit })
      .from(balls)
      .where(
        sql`match_id='demo' and ${scope}
      and commentary_status='pending' and commentary is null and commentary_attempts < ${attemptLimit}
      and commentary_next_retry_at <= ${now}`,
      )
      .orderBy(history ? balls.seq : desc(balls.seq))
      .limit(1)
      .for('update', { skipLocked: true })
    if (!candidate) return { kind: 'idle' as const }
    const { row } = candidate
    const { prompt, validate } = (settings.compact ? compactCommentary : commentaryPrompt)(
      serializeDelivery(row),
      settings.maxTokens,
    )
    const call = prepare(settings.provider, prompt)
    const denied = await reserve(tx, call, settings.budget, history)
    if (denied) return { kind: 'limited' as const, denied }
    const attempt = row.commentaryAttempts + 1
    await tx
      .update(balls)
      .set({
        commentaryStatus: 'processing',
        commentaryClaimedAt: now,
        commentaryClaimId: call.id,
        commentaryAttempts: attempt,
      })
      .where(key(row.seq))
    return {
      kind: 'claimed' as const,
      call,
      seq: row.seq,
      attempt,
      final: attempt >= candidate.attemptLimit,
      validate,
    }
  })
}
type Job = Extract<Awaited<ReturnType<typeof claim>>, { kind: 'claimed' }>

export async function complete(
  db: NodePgDatabase,
  job: Job,
  response: Awaited<ReturnType<typeof invoke<string>>>,
  at?: Date,
) {
  const { result, metrics, waitMs } = response
  const { call, seq, attempt } = job
  const status = result.ok ? 'ready' : result.error.permanent || job.final ? 'failed' : 'pending'
  const now = clock(at)
  const backoff = Math.max(waitMs, Math.ceil(3000 * 4 ** (attempt - 1) * (1 + Math.random())))
  return matchTransaction(db, async (tx) => {
    // The reservation belongs to this call even when the lease is lost.
    await account(tx, call, response)
    const [row] = await tx
      .update(balls)
      .set({
        ...released,
        commentaryStatus: status,
        ...(result.ok
          ? {
              commentary: result.value,
              commentaryModel: call.model,
              inputTokens: metrics.inputTokens ?? null,
              outputTokens: metrics.outputTokens ?? null,
            }
          : { commentaryNextRetryAt: sql`${now} + ${backoff} * interval '1 millisecond'` }),
      })
      .where(
        and(
          key(seq),
          eq(balls.commentaryStatus, 'processing'),
          eq(balls.commentaryClaimId, call.id),
          sql`commentary_claimed_at > ${now} - ${lease}`,
        ),
      )
      .returning()
    if (!row) return
    if (status !== 'pending') await record(tx, seq, status === 'failed')
    return serializeDelivery(row)
  })
}

async function patch(cache: RecentBalls | undefined, ball: ReturnType<typeof serializeDelivery>) {
  try {
    await cache?.enrich(ball)
  } catch {
    console.warn('Commentary cache unavailable')
  }
}

export async function runOne(
  db: NodePgDatabase,
  settings: Settings,
  stop: AbortSignal,
  cache?: RecentBalls,
  only?: number,
  history = false,
) {
  stop.throwIfAborted()
  const job = await claim(db, settings, only, undefined, history)
  if (job.kind === 'expired') {
    await patch(cache, job.ball)
    return { kind: 'failed', seq: job.ball.seq }
  }
  if (job.kind !== 'claimed') return job
  const signal = AbortSignal.any([stop, AbortSignal.timeout(settings.timeoutMs)])
  const response = await invoke(job.call, signal, job.validate)
  logCall(job.call, response)
  const ball = await complete(db, job, response)
  if (!ball) return { kind: 'stale', seq: job.seq }
  if (ball.commentaryStatus !== 'pending') await patch(cache, ball)
  return { kind: ball.commentaryStatus, seq: job.seq, attempt: job.attempt }
}

export async function commentaryStatus(db: NodePgDatabase) {
  const summary = await db.execute(sql`select commentary_status as status,count(*)::int as count,
    min(created_at) filter(where commentary_status<>'ready') as oldest
    from balls where match_id='demo' group by commentary_status`)
  return summary.rows
}

export async function runWorker(
  db: NodePgDatabase,
  settings: Settings,
  stop: AbortSignal,
  cache?: RecentBalls,
) {
  let nextReport = 0
  async function lane(recover: boolean) {
    while (!stop.aborted) {
      let wait = 500
      try {
        if (Date.now() >= nextReport) {
          nextReport = Date.now() + 60000
          // Avoid scanning the full archive on a generation lane. The status command
          // provides the detailed historical report on demand.
          const pending =
            await db.execute(sql`select seq,created_at from balls where match_id='demo'
           and commentary_status='pending' and seq>${settings.afterSeq ?? 0} order by seq limit 1`)
          console.info(
            JSON.stringify({ event: 'commentary_queue', oldestPending: pending.rows[0] ?? null }),
          )
        }
        const live = await runOne(db, settings, stop, cache)
        const historical = live.kind === 'idle' && recover && settings.afterSeq !== undefined
        const outcome = historical ? await runOne(db, settings, stop, cache, undefined, true) : live
        markProgress()
        if (outcome.kind !== 'idle')
          console.info(JSON.stringify({ event: 'commentary', ...outcome }))
        if ('denied' in outcome)
          wait = historical
            ? 1500
            : outcome.denied === 'slots'
              ? 1000
              : outcome.denied.endsWith('d')
                ? 60000
                : 10000
        else if (outcome.kind !== 'idle') wait = 50
      } catch {
        if (!stop.aborted) console.warn('Commentary job unavailable, retrying')
        wait = 3000
      }
      await sleep(wait, undefined, { signal: stop }).catch(() => {})
    }
  }
  await Promise.all(
    Array.from({ length: settings.concurrency }, (_, i) => lane(i === settings.concurrency - 1)),
  )
}
