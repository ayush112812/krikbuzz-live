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
type Diagnostic =
  | 'json_validation'
  | 'malformed_json'
  | 'incomplete'
  | 'length'
  | 'refusal'
  | 'oversized'
  | 'model_mismatch'
  | 'semantic'
  | 'unprocessable'
  | 'bad_request'
export class ProviderError extends Error {
  constructor(
    readonly kind: Fault,
    readonly waitMs = 0,
    readonly usage?: Usage,
    readonly diagnostic?: Diagnostic,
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

export { setting, limits } from './capacity.js'
import { limits, usageWindow } from './capacity.js'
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

// Callers sharing a provider take its short transaction lock before reading counters.
// Under READ COMMITTED the next statement sees the previous holder's insert.
export async function reserve(tx: NodePgDatabase, call: Call, budget: Limits, recovery = false) {
  const { provider, model, feature, reserved, id } = call
  await tx.execute(sql`select pg_advisory_xact_lock(19142,hashtext(${provider}))`)
  const blocked = await tx.execute(sql`select 1 from ai_requests where provider=${provider}
    and cooldown > statement_timestamp() and (model=${model} or outcome in ('credentials','rate')) limit 1`)
  if (blocked.rowCount) return 'cooldown'
  const usage = await usageWindow(tx, provider, model, feature)
  const org = usage.rows.find((r) => r.scope === 'org')!
  // Reserve unknown tokens at the highest output price for the selected model.
  const rate = provider === 'cloudflare' ? 112 : model === 'openai/gpt-oss-20b' ? 360 : 710
  if (budget.cents && org.nano + reserved * rate > budget.cents * 10000000) return 'spend'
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
    const cap =
      budget.features?.[feature][metric] ??
      (metric === 'slots' ? Math.max(1, Math.round(allocation)) : Math.floor(allocation))
    if (increment > ceiling || (recovery && increment > budget.history[metric])) return metric
    // A scope with no prior calls has no GROUP BY row.
    if (
      increment > cap ||
      usage.rows.some((row) => {
        if (row.scope === 'history')
          return recovery && row[metric] + increment > budget.history[metric]
        const max =
          row.scope === 'feature'
            ? cap
            : row.scope === 'model'
              ? budget.model[metric]
              : budget.org[metric]
        // Keep space for live activity when recovering older requests.
        const headroom =
          recovery && budget.features
            ? metric === 'slots'
              ? Number(max > 1)
              : metric === 'rpm'
                ? Math.ceil(max * 0.1)
                : metric === 'tpm'
                  ? Math.ceil(max * 0.1)
                  : 0
            : 0
        return row[metric] + increment + headroom > max
      })
    )
      return metric
  }
  await tx
    .insert(aiRequests)
    .values({ id, provider, model, feature, reserved, recovery, startedAt: sql`clock_timestamp()` })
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
      throw new ProviderError('invalid', 0, usage, 'semantic')
    }
  } catch (error) {
    if (error instanceof ProviderError) {
      usage ??= error.usage
      waitMs = Math.max(waitMs, error.waitMs)
    }
    const fault = signal.aborted
      ? new ProviderError(signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled')
      : error instanceof ProviderError
        ? error
        : new ProviderError('network')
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

export function logCall(call: Call, { metrics, result }: Awaited<ReturnType<typeof invoke>>) {
  const { feature, provider, model, reserved } = call
  console.info(
    JSON.stringify({
      event: 'inference',
      feature,
      provider,
      model,
      reserved,
      ...metrics,
      ...(!result.ok && { diagnostic: result.error.diagnostic }),
    }),
  )
}
