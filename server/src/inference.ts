import { randomUUID } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { aiRequests } from './schema.js'

type Feature = 'commentary' | 'moderation' | 'ask' | 'summary'
type Fault =
  | 'rate'
  | 'timeout'
  | 'cancelled'
  | 'credentials'
  | 'configuration'
  | 'network'
  | 'server'
  | 'invalid'
export class ProviderError extends Error {
  constructor(
    readonly kind: Fault,
    readonly waitMs = 0,
    readonly usage?: Usage,
  ) {
    super(kind)
  }
  get permanent() {
    return this.kind === 'credentials' || this.kind === 'configuration'
  }
}

export type Prompt = {
  system: string
  data: string
  maxTokens: number
} & (
  | { feature: 'commentary' | 'moderation'; field: string; choices?: string[] }
  | { feature: 'ask' | 'summary'; schema: Record<string, unknown> }
)
type Usage = { inputTokens: number; outputTokens: number }
export interface Provider {
  name: string
  model: string
  prepare(prompt: Prompt): {
    reserved: number
    send(signal: AbortSignal): Promise<{ value: unknown; usage?: Usage; waitMs?: number }>
  }
}

export function setting(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  max = 1_000_000_000,
) {
  const raw = env[key] ?? String(fallback)
  if (!/^[1-9]\d*$/.test(raw) || Number(raw) > max) throw new Error('Invalid limit for ' + key)
  return Number(raw)
}

export function limits(env: NodeJS.ProcessEnv, model: string) {
  function caps(prefix: string) {
    return {
      rpm: setting(env, prefix + '_RPM', 10),
      rpd: setting(env, prefix + '_RPD', 100),
      tpm: setting(env, prefix + '_TPM', 8000),
      tpd: setting(env, prefix + '_TPD', 200000),
      slots: setting(env, prefix + '_CONCURRENCY', 3, 32),
    }
  }
  const commentary = setting(env, 'AI_COMMENTARY_PERCENT', 60, 99)
  const moderation = setting(env, 'AI_MODERATION_PERCENT', 30, 99)
  if (commentary + moderation >= 100) throw new Error('Leave capacity for questions')
  const ask = setting(env, 'AI_ASK_PERCENT', 100 - commentary - moderation, 99)
  if (commentary + moderation + ask > 100) throw new Error('Invalid feature shares')
  return {
    org: caps('AI'),
    model: caps('AI_' + model.replace(/[^a-z0-9]/gi, '_').toUpperCase()),
    commentary,
    moderation,
    ask,
    summary: {
      rpm: setting(env, 'AI_SUMMARY_RPM', 1),
      rpd: setting(env, 'AI_SUMMARY_RPD', 3),
      tpm: setting(env, 'AI_SUMMARY_TPM', 4000),
      tpd: setting(env, 'AI_SUMMARY_TPD', 12000),
      slots: 1,
    },
    askMinute: { rpm: setting(env, 'AI_ASK_RPM', 1), tpm: setting(env, 'AI_ASK_TPM', 6000) },
  }
}
type Limits = ReturnType<typeof limits>
export type Call = ReturnType<Provider['prepare']> & {
  id: string
  provider: string
  model: string
  feature: Feature
}
export function prepare(provider: Provider, prompt: Prompt): Call {
  return {
    ...provider.prepare(prompt),
    id: randomUUID(),
    provider: provider.name,
    model: provider.model,
    feature: prompt.feature,
  }
}

// All callers take the same short transaction lock before reading counters.
// Under READ COMMITTED the next statement sees the previous holder's insert.
export async function reserve(tx: NodePgDatabase, call: Call, budget: Limits) {
  const { provider, model, feature, reserved, id } = call
  await tx.execute(sql`select pg_advisory_xact_lock(19141,1)`)
  const blocked = await tx.execute(sql`select 1 from ai_requests where provider=${provider}
    and cooldown > statement_timestamp() and (model=${model} or outcome in ('credentials','rate')) limit 1`)
  if (blocked.rowCount) return 'cooldown'
  const usage = await tx.execute<{
    scope: string
    rpm: number
    rpd: number
    tpm: number
    tpd: number
    slots: number
  }>(sql`with recent as (
    select model, feature,
      started_at > statement_timestamp() - interval '1 minute' as minute,
      finished_at is null and started_at > statement_timestamp() - interval '30 seconds' as active,
      coalesce(input_tokens+output_tokens,reserved) as tokens
    from ai_requests where provider=${provider} and started_at > statement_timestamp() - interval '24 hours'
  ) select case when grouping(model)=0 then 'model' when grouping(feature)=0 then 'feature' else 'org' end as scope,
    count(*) filter(where minute)::int rpm, count(*)::int rpd,
    coalesce(sum(tokens) filter(where minute),0)::float8 tpm, coalesce(sum(tokens),0)::float8 tpd,
    count(*) filter(where active)::int slots
  from recent group by grouping sets((), (model), (feature))
  having (grouping(model)=1 or model=${model}) and (grouping(feature)=1 or feature=${feature})`)
  for (const metric of ['slots', 'rpd', 'tpd', 'rpm', 'tpm'] as const) {
    const increment = metric === 'tpd' || metric === 'tpm' ? reserved : 1
    const share = feature === 'summary' ? 0 : budget[feature] / 100
    const ceiling = Math.min(budget.org[metric], budget.model[metric])
    // A whole structured request can exceed a small daily share prorated to one minute.
    // Use explicit burst limits, still inside BOTH rolling ceilings even on the first call.
    const allocation =
      feature === 'summary'
        ? Math.min(ceiling, budget.summary[metric])
        : feature === 'ask' && (metric === 'rpm' || metric === 'tpm')
          ? Math.min(ceiling, budget.askMinute[metric])
          : ceiling * share
    const cap = metric === 'slots' ? Math.max(1, Math.round(allocation)) : Math.floor(allocation)
    // A scope with no prior calls has no GROUP BY row.
    if (
      increment > cap ||
      usage.rows.some(
        (row) =>
          row[metric] + increment >
          (row.scope === 'feature'
            ? cap
            : row.scope === 'model'
              ? budget.model[metric]
              : budget.org[metric]),
      )
    )
      return metric
  }
  await tx
    .insert(aiRequests)
    .values({ id, provider, model, feature, reserved, startedAt: sql`clock_timestamp()` })
  return null
}

export async function invoke<T>(call: Call, signal: AbortSignal, validate: (value: unknown) => T) {
  const start = performance.now()
  let usage: Usage | undefined
  let waitMs = 0
  let result: { ok: true; value: T } | { ok: false; error: ProviderError }
  try {
    signal.throwIfAborted()
    const response = await call.send(signal)
    usage = response.usage
    waitMs = response.waitMs ?? 0
    signal.throwIfAborted()
    try {
      result = { ok: true, value: validate(response.value) }
    } catch {
      throw new ProviderError('invalid')
    }
  } catch (error) {
    if (error instanceof ProviderError) usage ??= error.usage
    const fault = signal.aborted
      ? new ProviderError(signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled')
      : error instanceof ProviderError
        ? error
        : new ProviderError('network')
    waitMs = Math.max(waitMs, fault.waitMs)
    result = { ok: false, error: fault }
  }
  const metrics = {
    ...usage,
    latencyMs: Math.round(performance.now() - start),
    outcome: result.ok ? 'ok' : result.error.kind,
  }
  return { result, metrics, waitMs }
}

export async function account(
  db: NodePgDatabase,
  call: Call,
  response: Awaited<ReturnType<typeof invoke>>,
) {
  const { metrics, result, waitMs } = response
  const cooldown =
    !result.ok && result.error.permanent
      ? sql`'infinity'::timestamptz`
      : waitMs
        ? sql`clock_timestamp()+${waitMs} * interval '1 millisecond'`
        : null
  const [updated] = await db
    .update(aiRequests)
    .set({ ...metrics, cooldown, finishedAt: sql`clock_timestamp()` })
    .where(and(eq(aiRequests.id, call.id), sql`finished_at is null`))
    .returning({ id: aiRequests.id })
  if (!updated) throw new Error('Missing reservation')
}

export function logCall(call: Call, { metrics }: Awaited<ReturnType<typeof invoke>>) {
  const { feature, provider, model, reserved } = call
  console.info(
    JSON.stringify({ event: 'inference', feature, provider, model, reserved, ...metrics }),
  )
}
