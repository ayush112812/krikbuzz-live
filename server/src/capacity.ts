import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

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

type Caps = { rpm: number; rpd: number; tpm: number; tpd: number; slots: number }
const development: Caps = { rpm: 10, rpd: 100, tpm: 8000, tpd: 200000, slots: 3 }
const continuous: Caps = { rpm: 100, rpd: 42000, tpm: 150000, tpd: 17000000, slots: 16 }
function caps(env: NodeJS.ProcessEnv, prefix: string, defaults: Caps) {
  return {
    rpm: setting(env, prefix + '_RPM', defaults.rpm),
    rpd: setting(env, prefix + '_RPD', defaults.rpd),
    tpm: setting(env, prefix + '_TPM', defaults.tpm),
    tpd: setting(env, prefix + '_TPD', defaults.tpd),
    slots: setting(env, prefix + '_CONCURRENCY', defaults.slots, 32),
  }
}
export function limits(env: NodeJS.ProcessEnv, model: string, provider = 'groq') {
  const active = env.AI_PROFILE === 'continuous'
  if (env.AI_PROFILE && !active && env.AI_PROFILE !== 'development')
    throw new Error('Invalid AI profile')
  const defaults = active ? continuous : development
  const commentary = setting(env, 'AI_COMMENTARY_PERCENT', 60, 99)
  const moderation = setting(env, 'AI_MODERATION_PERCENT', 30, 99)
  if (commentary + moderation >= 100) throw new Error('Leave capacity for questions')
  const ask = setting(env, 'AI_ASK_PERCENT', 100 - commentary - moderation, 99)
  if (commentary + moderation + ask > 100) throw new Error('Invalid feature shares')
  const prefix = 'AI_' + provider.toUpperCase()
  const modelKey = model.replace(/[^a-z0-9]/gi, '_').toUpperCase()
  const summary = caps(
    env,
    'AI_SUMMARY',
    active
      ? { rpm: 2, rpd: 400, tpm: 15000, tpd: 500000, slots: 1 }
      : { rpm: 1, rpd: 3, tpm: 4000, tpd: 12000, slots: 1 },
  )
  return {
    org: caps(env, prefix, caps(env, 'AI', defaults)),
    model: caps(env, prefix + '_' + modelKey, caps(env, 'AI_' + modelKey, defaults)),
    commentary,
    moderation,
    ask,
    summary,
    askMinute: { rpm: setting(env, 'AI_ASK_RPM', 1), tpm: setting(env, 'AI_ASK_TPM', 6000) },
    features: active
      ? {
          commentary: caps(env, 'AI_COMMENTARY', {
            rpm: 34,
            rpd: 40000,
            tpm: 40000,
            tpd: 14000000,
            slots: 3,
          }),
          moderation: caps(env, 'AI_MODERATION', {
            rpm: 45,
            rpd: 900,
            tpm: 65000,
            tpd: 1000000,
            slots: 9,
          }),
          ask: caps(env, 'AI_ASK', { rpm: 10, rpd: 400, tpm: 30000, tpd: 1000000, slots: 3 }),
          summary,
        }
      : undefined,
    history: caps(env, 'AI_RECOVERY', { rpm: 4, rpd: 1200, tpm: 12000, tpd: 600000, slots: 1 }),
    // Estimated maximum rolling spend, in integer US cents, before any free allowance.
    cents: active
      ? setting(env, prefix + '_DAILY_CENTS', provider === 'cloudflare' ? 45 : 300)
      : undefined,
  }
}

// Sum complete bins and read only the two partial edges from the ledger.
// Keep the last minute raw so rolling minute and in-flight limits are exact.
export function usageWindow(tx: NodePgDatabase, provider: string, model: string, feature: string) {
  return tx.execute<{
    scope: string
    rpm: number
    rpd: number
    tpm: number
    tpd: number
    slots: number
    nano: number
  }>(sql`
 with bounds as (
 select statement_timestamp()-interval '24 hours' as cutoff,
 date_bin('15 minutes',statement_timestamp()-interval '24 hours',timestamptz 'epoch')+interval '15 minutes' as lo,
 date_bin('15 minutes',statement_timestamp()-interval '1 minute',timestamptz 'epoch') as hi
 ), recent as (
 select model,feature,recovery,requests as n,inputs,outputs,false as minute,false as active
 from ai_totals,bounds where provider=${provider} and bucket>=lo and bucket<hi
 union all
 select model,feature,recovery,1,coalesce(input_tokens,0),coalesce(output_tokens,reserved),
 started_at>statement_timestamp()-interval '1 minute',
 finished_at is null and started_at>statement_timestamp()-interval '30 seconds'
 from ai_requests,bounds where provider=${provider} and started_at>cutoff and started_at<lo
 union all
 select model,feature,recovery,1,coalesce(input_tokens,0),coalesce(output_tokens,reserved),
 started_at>statement_timestamp()-interval '1 minute',
 finished_at is null and started_at>statement_timestamp()-interval '30 seconds'
 from ai_requests,bounds where provider=${provider} and started_at>=hi
 )
 select case when grouping(model)=0 then 'model' when grouping(feature)=0 then 'feature'
 when grouping(recovery)=0 then 'history' else 'org' end as scope,
 count(*) filter(where minute)::int rpm, coalesce(sum(n),0)::int rpd,
 coalesce(sum(inputs+outputs) filter(where minute),0)::float8 tpm, coalesce(sum(inputs+outputs),0)::float8 tpd,
 coalesce(sum(case model when '@cf/ibm-granite/granite-4.0-h-micro' then inputs*17+outputs*112
 when 'openai/gpt-oss-20b' then inputs*170+outputs*360 else inputs*330+outputs*710 end),0)::float8 nano,
 count(*) filter(where active)::int slots
 from recent group by grouping sets((),(model),(feature),(recovery))
 having (grouping(model)=1 or model=${model}) and (grouping(feature)=1 or feature=${feature})
 and (grouping(recovery)=1 or recovery)`)
}
