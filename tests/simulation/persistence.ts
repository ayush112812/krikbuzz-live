import assert from 'node:assert/strict'
import { ballsResponse, liveScoreFromSnapshot, matchesResponse } from '@krikbuzz/shared'
import { createApp } from '../../server/src/app.js'
import { nextGame, playDelivery, startGame } from '../../server/src/cricket/game.js'
import { generateDelivery, seedGenerator } from '../../server/src/cricket/generator.js'
import { scorecard } from '../../server/src/cricket/scorecard.js'
import { balls, games, inningsSummaries } from '../../server/src/schema.js'
import { advanceMatch, intervalMs } from '../../server/src/writer.js'
import { isolatedMatch } from '../match-fixture.js'
import { verifyHistory } from './history.js'

// This uninterrupted stream is independent of the writer's database checkpoints.
function reference() {
  const expected: ReturnType<typeof playDelivery>[] = []
  for (let gameId = 1; gameId <= 5; gameId++) {
    let game = startGame(gameId)
    let generator = seedGenerator(gameId)
    while (!game.result) {
      const generated = generateDelivery(game.current, generator)
      const step = playDelivery(game, game.current.innings, generated.outcome)
      expected.push(step)
      game = step.state
      generator = generated.state
    }
  }
  return expected
}

async function verify() {
  const expected = reference()
  const fixture = await isolatedMatch()
  const { pool, db } = fixture
  const app = createApp({ db, check: async () => {}, close: async () => {} }, false)
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 })
    const firstDue = Date.now() + 60000
    const summaries = []
    const results = []
    const started = performance.now()

    async function commit(seq: number) {
      const now = new Date(firstDue + (seq - 1) * intervalMs)
      const result = await advanceMatch(db, 'demo', 'auto', now)
      assert.equal(result.kind, 'committed')
      assert.equal(result.seq, seq)
    }

    let history
    for (const [index, { state, inningsEnded, delivery }] of expected.entries()) {
      const seq = index + 1
      if (seq === expected.length) {
        history = await verifyHistory(
          app.server,
          pool,
          origin,
          expected.map((step) => step.delivery),
          () => commit(seq),
        )
      } else await commit(seq)
      if (!inningsEnded) continue

      summaries.push({
        gameId: state.gameId,
        innings: delivery.innings,
        finalSeq: seq,
        status: 'pending',
      })
      const response = await fetch(origin + '/api/matches')
      assert.equal(response.status, 200)
      const [snapshot] = matchesResponse.parse(await response.json()).matches
      assert(snapshot)
      const active = state.result ? nextGame(state) : state
      assert.equal(snapshot.gameId, active.gameId)
      assert.equal(snapshot.latestSeq, seq)
      assert.deepEqual(snapshot.predictionWindow, {
        gameId: active.gameId,
        innings: active.current.innings,
        over: 1,
      })
      const cards = active.firstInnings ? [active.firstInnings, active.current] : [active.current]
      assert.deepEqual(snapshot.scorecard.innings, cards.map(scorecard))
      const closed = await fetch(origin + '/api/matches/demo/balls?since=' + (seq - 1))
      const [last] = ballsResponse.parse(await closed.json()).balls
      assert.deepEqual(last?.after, liveScoreFromSnapshot(snapshot))
      assert.deepEqual(last?.score, delivery.score)
      if (state.result) {
        assert.deepEqual(snapshot.recentBalls, [])
        assert(snapshot.previousResult)
        assert.equal(snapshot.previousResult.gameId, state.gameId)
        const { result } = snapshot.previousResult
        if (state.result.by === 'tie') assert.equal(result, 'Tie')
        else {
          const { winner, margin, by } = state.result
          const unit = margin === 1 ? by.slice(0, -1) : by
          assert.equal(result, `${winner} won by ${margin} ${unit}`)
        }
        results.push(result)
      } else {
        assert.equal(snapshot.recentBalls.length, 24)
        assert.partialDeepStrictEqual(snapshot.recentBalls.at(-1), {
          ...delivery,
          seq,
          inningsEnded: true,
        })
      }
    }

    const archive = await db.select().from(games).orderBy(games.gameId)
    const finished = expected.filter((step) => step.state.result)
    assert.equal(archive.length, finished.length + 1)
    let startSeq = 1
    for (const [index, { state }] of finished.entries()) {
      const { firstInnings, current: secondInnings } = state
      assert(firstInnings)
      const endSeq = startSeq + firstInnings.deliveries + secondInnings.deliveries - 1
      const archived = archive[index]!
      assert(archived.endedAt && archived.result)
      assert.partialDeepStrictEqual(archived, {
        matchId: 'demo',
        gameId: state.gameId,
        startSeq,
        endSeq,
        result: results[index],
        firstRuns: firstInnings.runs,
        firstWickets: firstInnings.wickets,
        secondRuns: secondInnings.runs,
        secondWickets: secondInnings.wickets,
      })
      assert.deepEqual(archived.scorecard, { firstInnings, secondInnings })
      startSeq = endSeq + 1
    }
    assert.partialDeepStrictEqual(archive.at(-1), {
      gameId: finished.length + 1,
      startSeq: expected.length + 1,
      endSeq: null,
      result: null,
    })
    const work = await db
      .select({
        gameId: inningsSummaries.gameId,
        innings: inningsSummaries.innings,
        finalSeq: inningsSummaries.finalSeq,
        status: inningsSummaries.status,
      })
      .from(inningsSummaries)
      .orderBy(inningsSummaries.finalSeq)
    assert.deepEqual(work, summaries)

    const stored = await db.select().from(balls).orderBy(balls.seq)
    assert.equal(stored.length, expected.length)
    for (const [index, row] of stored.entries()) {
      const { delivery, state, overEnded, inningsEnded } = expected[index]!
      assert.partialDeepStrictEqual(row, {
        seq: index + 1,
        matchId: 'demo',
        gameId: delivery.gameId,
        innings: delivery.innings,
        publishedAt: null,
        commentaryStatus: 'pending',
        commentary: null,
        commentaryAttempts: 0,
        scoreAfter: {
          ...delivery.score,
          overEnded,
          inningsEnded,
          gameEnded: Boolean(state.result),
          result: state.result ? results[state.gameId - 1] : null,
        },
      })
    }
    console.log({
      games: finished.length,
      innings: work.length,
      deliveries: stored.length,
      sequences: [stored[0]!.seq, stored.at(-1)!.seq],
      results,
      ...history,
      elapsedMs: Math.round(performance.now() - started),
    })
  } finally {
    try {
      await app.close()
    } finally {
      await fixture.close()
    }
  }
}

verify().catch((error: unknown) => {
  console.error(
    error instanceof assert.AssertionError ? error.message : 'Persistent simulation check failed',
  )
  process.exitCode = 1
})
