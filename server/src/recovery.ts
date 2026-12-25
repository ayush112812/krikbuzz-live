import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { matchTransaction } from './transaction.js'

export type Queue = 'commentary' | 'summary'

// Activation is a one-time cursor per feature. Lock against the writer so
// a concurrently committing delivery belongs to exactly one side.
export function activate(db: NodePgDatabase, feature: Queue) {
  return matchTransaction(db, async (tx) => {
    const [cursor] = (
      await tx.execute<{ latest_seq: number }>(
        sql`select latest_seq from matches where id='demo' for update`,
      )
    ).rows
    if (!cursor) throw new Error('Missing demo')
    await tx.execute(sql`insert into ai_activation(feature,after_seq) values(${feature},${cursor.latest_seq})
 on conflict(feature) do nothing`)
    const [row] = (
      await tx.execute<{ after_seq: number }>(
        sql`select after_seq from ai_activation where feature=${feature}`,
      )
    ).rows
    return row!.after_seq
  })
}

// One operator-approved final attempt. The immutable failure event retains
// its position even if a subsequent success arrives much later.
export function reopen(db: NodePgDatabase, seq: number) {
  return matchTransaction(db, async (tx) => {
    const allowed = await tx.execute(sql`insert into commentary_retry(seq,previous_attempts)
 select seq,commentary_attempts from balls where match_id='demo' and seq=${seq}
 and commentary_status='failed' and commentary is null for update
 on conflict(seq) do nothing returning seq`)
    if (!allowed.rowCount) throw new Error('Ineligible for retry')
    await tx.execute(sql`update balls set commentary_status='pending',
 commentary_next_retry_at=greatest(commentary_next_retry_at,clock_timestamp())
 where match_id='demo' and seq=${seq}`)
  })
}

export async function diagnostics(db: NodePgDatabase) {
  const queues = await db.execute(sql`
 with jobs as (
 select 'commentary' feature, seq,commentary_status status,created_at,commentary_attempts attempts,
 commentary_claimed_at+interval '30 seconds' expires from balls where match_id='demo' and commentary_status<>'ready'
 union all
 select 'summary',final_seq,status,created_at,attempts,available_at from innings_summaries where match_id='demo' and status<>'ready')
 select feature,status,after_seq,count(*) unresolved,count(*) filter(where seq<=after_seq) before_activation,
 max(extract(epoch from now()-created_at)) oldest_seconds,count(*) filter(where attempts>0) attempted,sum(greatest(attempts-1,0)) retries,
 count(*) filter(where status='processing' and expires>now()) active,
 count(*) filter(where status='processing' and expires<=now()) expired
 from jobs left join ai_activation using(feature) group by feature,status,after_seq`)
  const usage =
    await db.execute(sql`select provider,model,feature,recovery,outcome,count(*) requests,
 count(*) filter(where input_tokens is null) unknown_usage,
 sum(coalesce(input_tokens+output_tokens,reserved)) charged_tokens,max(cooldown) filter(where cooldown>now())::text cooldown
 from ai_requests where started_at>now()-interval '24 hours' or cooldown>now()
 group by provider,model,feature,recovery,outcome`)
  return {
    activation: (await db.execute(sql`select * from ai_activation`)).rows,
    queues: queues.rows,
    usage: usage.rows,
  }
}
