import { readResponse } from '../../server/src/groq.js'
import assert from 'node:assert/strict'
import { drizzle } from 'drizzle-orm/node-postgres'
import { setTimeout as delay } from 'node:timers/promises'
import { runSummary } from '../../server/src/summary-worker.js'
import { syntheticWorker } from '../ai/summary.js'
import { eventually, type Cluster } from './cluster.js'

// The first job exists at prefill. The second is inserted at game rollover.
// Omit Redis hints here to exercise both hubs' persistent reconciliation.
export async function summaryLoad(c: Cluster, mode: string) {
  assert(['slow', 'normal', 'failed', 'incident'].includes(mode))
  const pool = c.connectPool()
  const db = drizzle(pool)
  const settings = syntheticWorker(
    mode === 'slow' ? 3400 : 125,
    mode === 'failed' ? 'server' : undefined,
  )
  const results: string[] = []
  const incident = mode === 'incident'
  let calls = 0
  if (incident) {
    const base = settings.provider
    settings.provider = {
      ...base,
      name: 'test-recaps',
      model: 'openai/gpt-oss-20b',
      prepare(prompt) {
        const call = base.prepare(prompt)
        return {
          ...call,
          async send(signal) {
            calls++
            if (calls === 3) return call.send(signal)
            const limited = calls === 4
            const response = Response.json(
              { error: { type: 'invalid_request_error', code: 'json_validate_failed' } },
              { status: limited ? 429 : 400, headers: limited ? { 'Retry-After': '90' } : {} },
            )
            return readResponse(response, signal, settings.provider.model)
          },
        }
      },
    }
  }
  try {
    for (let i = 0; i < 2; i++) {
      await eventually(
        async () =>
          Number((await pool.query('select count(*) from innings_summaries')).rows[0].count) > i,
        140000,
      )
      if (incident && i === 0) {
        for (let n = 0; n < 2; n++) {
          results.push(await runSummary(db, settings, new AbortController().signal))
          assert.equal(results.at(-1), 'delayed')
          // Respect the worker's persisted backoff without generating 40
          // unrelated SELECTs per second while waiting for the retry.
          const next = await pool.query(
            "select ceil(extract(epoch from available_at-now())*1000)::int wait from innings_summaries where status='pending'",
          )
          assert.equal(next.rowCount, 1)
          const ms = next.rows[0].wait
          assert(ms > 0 && ms < 50000)
          await delay(ms + 100)
        }
      }
      const result = await runSummary(db, settings, new AbortController().signal)
      results.push(result)
      assert.equal(result, mode === 'failed' || (incident && i === 1) ? 'delayed' : 'ready')
      if (i === 0) await delay(500)
    }
    if (incident) {
      assert.equal(calls, 4)
      const ledger = await pool.query(
        "select outcome,cooldown>now() as held from ai_requests where feature='summary' order by started_at",
      )
      assert.deepEqual(
        ledger.rows.map((r) => r.outcome),
        ['invalid', 'invalid', 'ok', 'rate'],
      )
      assert.equal(ledger.rows.at(-1).held, true)
      await eventually(async () => c.fans.every((f) => f.summaries.length === 1))
    } else if (mode !== 'failed')
      await eventually(async () => c.fans.every((f) => f.summaries.length === 2))
  } finally {
    await pool.end()
  }
  return () => {
    for (const fan of c.fans) {
      assert.deepEqual(
        fan.summaries.map((s) => [s.gameId, s.innings, s.status, s.highlights?.length]),
        incident
          ? [[1, 1, 'ready', 3]]
          : mode === 'failed'
            ? []
            : [
                [1, 1, 'ready', 3],
                [1, 2, 'ready', 3],
              ],
      )
    }
    console.log(
      JSON.stringify({
        summaries: results,
        summaryReceipts: c.fans.reduce((n, f) => n + f.summaries.length, 0),
      }),
    )
  }
}
