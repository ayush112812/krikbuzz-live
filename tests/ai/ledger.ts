import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import { limits, reserve, type Call } from '../../server/src/inference.js'
import { isolatedMatch } from '../match-fixture.js'
import { distribution } from '../realtime/loopback.js'
import { observePool, clock } from '../realtime/probes.js'

for (const days of [1, 7]) {
  const c = await isolatedMatch()
  const pools = [c.pool, c.connect(), c.connect(), c.connect()]
  const model = 'openai/gpt-oss-20b'
  const env = {
    AI_RPD: '100000',
    AI_TPD: '100000000',
    AI_RPM: '500',
    AI_TPM: '1000000',
    AI_CONCURRENCY: '32',
    AI_OPENAI_GPT_OSS_20B_RPD: '100000',
    AI_OPENAI_GPT_OSS_20B_TPD: '100000000',
    AI_OPENAI_GPT_OSS_20B_RPM: '500',
    AI_OPENAI_GPT_OSS_20B_TPM: '1000000',
    AI_OPENAI_GPT_OSS_20B_CONCURRENCY: '32',
    AI_SUMMARY_RPD: '1000',
    AI_SUMMARY_TPD: '1000000',
    AI_SUMMARY_RPM: '100',
  }
  const budget = limits(env, model)
  try {
    const n = 35245 * days
    for (let offset = 0; offset < n; offset += 5000)
      await c.pool.query(
        `insert into ai_requests (id,provider,model,feature,reserved,started_at,finished_at,input_tokens,output_tokens,outcome)
 select gen_random_uuid(),'groq',case when k<132 then 'openai/gpt-oss-120b' else $1 end,
 case when k<132 then 'ask' when k<395 then 'moderation' when k<685 then 'summary' else 'commentary' end,
 1500, t,t+interval '500 ms',case when k<132 then 696 when k<395 then 243 when k<685 then 363 else 216 end,
 case when k<132 then 87 when k<395 then 32 when k<685 then 258 else 62 end,'ok'
 from (select (i*379)%35245 k, now()-interval '1 day'*i/35245 t from generate_series($3::int,$2::int) i) s`,
        [model, Math.min(n, offset + 5000), offset + 1],
      )
    await c.pool.query('analyze ai_requests')
    let query = '',
      values: unknown[] = []
    const wait: number[] = [],
      latency: number[] = []
    const probes = observePool(...pools)
    const clients = pools.map((pool, i) => {
      pool.options.max = i < 2 ? 3 : 1
      return drizzle(pool, {
        logger: {
          logQuery(sql, params) {
            if (sql.includes('grouping(')) {
              query = sql
              values = params
            }
          },
        },
      })
    })
    async function request(index: number) {
      const feature = index < 2 ? 'moderation' : index === 2 ? 'commentary' : 'summary'
      const call: Call = {
        id: randomUUID(),
        provider: 'groq',
        model,
        feature,
        reserved: 1000,
        send: async () => {
          throw new Error('No network')
        },
      }
      const start = clock()
      await clients[index]!.transaction(async (tx) => {
        const run = tx.execute.bind(tx)
        tx.execute = new Proxy(run, {
          apply(target, receiver, args) {
            const t = clock()
            const result = Reflect.apply(target, receiver, args)
            if (
              args[0]?.queryChunks?.some((v: { value?: string[] }) =>
                v.value?.[0]?.includes('pg_advisory_xact_lock'),
              )
            )
              return result.then((r: unknown) => {
                wait.push(clock() - t)
                return r
              })
            return result
          },
        })
        assert.equal(await reserve(tx, call, budget), null)
      })
      latency.push(clock() - start)
      await pools[index]!.query(
        "update ai_requests set finished_at=now(), outcome='ok',input_tokens=216,output_tokens=62 where id=$1",
        [call.id],
      )
    }
    for (let i = 0; i < 8; i++) await request(2)
    const serial = distribution(latency.splice(0))
    wait.length = 0
    for (let i = 0; i < 6; i++) await Promise.all([0, 1, 0, 1, 0, 1, 0, 1, 2, 3].map(request))
    const { busy, waiting, acquireMs } = probes.report()
    const plan = await c.pool.query('explain (analyze,buffers) ' + query, values)
    console.log(
      JSON.stringify({
        n,
        serial,
        burst: distribution(latency),
        lock: distribution(wait),
        busy,
        waiting,
        acquireMs,
      }),
    )
    console.log(
      plan.rows
        .map((r) => r['QUERY PLAN'])
        .filter((s) => /Scan|Execution Time|Buffers:/.test(s))
        .join('\n'),
    )
  } finally {
    await Promise.all(pools.slice(1).map((p) => p.end()))
    await c.close()
  }
}
