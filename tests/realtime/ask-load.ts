import assert from 'node:assert/strict'
import { askResponse, type PublicBall } from '@krikbuzz/shared'
import { distribution } from './loopback.js'
import type { Cluster } from './cluster.js'
import type { Mode } from '../ask/fixture.js'

export function askLoad(c: Cluster, origins: string[], mode: Mode) {
  const results: Promise<{ seq: number; status: number; ms: number; body: unknown }>[] = []
  const question = 'What happened on the last delivery?'
  async function ask(origin: string, seq: number) {
    const start = performance.now()
    const res = await fetch(origin + '/api/matches/demo/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question }),
      signal: AbortSignal.timeout(10000),
    })
    const body: unknown = await res.json()
    return { seq, status: res.status, ms: performance.now() - start, body }
  }
  return {
    offer(seq: number) {
      // One shared loopback IP. Leave space between attempts in each rolling window.
      if ((seq - 218) % 6 === 0) results.push(ask(origins[results.length % 2]!, seq))
    },
    async verify(ledger: PublicBall[]) {
      const replies = await Promise.all(results)
      assert.equal(replies.length, 9)
      const failed = replies.filter((x) => x.status !== 200).length
      console.log(
        JSON.stringify({
          ask: mode,
          requests: replies.length,
          failed,
          requestMs: distribution(replies.map((x) => x.ms)),
        }),
      )
      for (const { seq, status, body } of replies) {
        if (mode === 'failed') {
          assert.equal(status, 503)
          continue
        }
        assert.equal(status, 200)
        const answer = askResponse.parse(body)
        assert.equal(answer.asOfSeq, seq)
        const ball = ledger.find((b) => b.seq === seq)!
        assert.equal(answer.gameId, ball.after!.gameId)
        if (ball.gameEnded) assert.equal(answer.status, 'empty')
        else {
          assert.equal(answer.status, 'answered')
          assert.equal(answer.evidence[0]?.samples[0]?.seq, seq)
          assert(answer.answer.includes(ball.batter) && answer.answer.includes(ball.bowler))
        }
      }
      const { rows } = await c.pool.query(
        "select outcome, finished_at from ai_requests where feature='ask'",
      )
      assert.equal(rows.length, replies.length)
      assert(
        rows.every(
          (row) => row.finished_at && row.outcome === (mode === 'failed' ? 'server' : 'ok'),
        ),
      )
    },
  }
}
