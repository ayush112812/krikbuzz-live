import { expect, it } from 'vitest'
import { publicBall, liveScoreFromSnapshot, type PublicBall } from '@krikbuzz/shared'
import { displayOver, deliveryLabel } from '../../client/src/over.js'
import { startGame, playDelivery, nextGame } from '../../server/src/cricket/game.js'
import type { Outcome } from '../../server/src/cricket/delivery.js'
import { activeScore } from '../../server/src/public-score.js'

const dot = { kind: 'bat', completedRuns: 0 } as const
const one = { kind: 'bat', completedRuns: 1 } as const
const four = { kind: 'bat', boundary: 4 } as const
const wicket = { kind: 'wicket', dismissal: 'caught' } as const
const wide = { kind: 'wide', completedRuns: 0 } as const
const noBall = { kind: 'noBall', completedRuns: 0 } as const

function innings() {
  let game = startGame()
  const log: PublicBall[] = []
  return (...events: Outcome[]) => {
    for (const outcome of events) {
      const { delivery, state, overEnded, inningsEnded } = playDelivery(
        game,
        game.current.innings,
        outcome,
      )
      log.push(
        publicBall.parse({
          ...delivery,
          overs: delivery.score.overs,
          seq: log.length + 1,
          type: 'ball',
          matchId: 'demo',
          overEnded,
          inningsEnded,
          gameEnded: !!state.result,
          result: null,
          createdAt: new Date().toISOString(),
          commentary: null,
          commentaryStatus: 'pending',
        }),
      )
      game = state.result ? nextGame(state) : state
    }
    const score = liveScoreFromSnapshot(activeScore(game, 'live'))
    const recent = log.slice(-24)
    return { score, ...displayOver(score, recent), last: recent.at(-1)! }
  }
}

it('holds all seven markers at the end of the chase opening over until the next attempt', () => {
  const play = innings()
  const transition = play(...Array(41).fill(four), ...Array(79).fill(dot))
  expect(deliveryLabel(transition.last)).toBe('19.6')
  expect(transition.last.overs).toBe('20.0')
  expect(transition.balls).toEqual([])
  expect(transition.score).toMatchObject({ target: 165, innings: 2 })
  const five = play(wide, one, dot, one, four, dot)
  expect(five.score).toMatchObject({ runs: 7, wickets: 0, overs: '0.5' })
  expect(five.remaining).toBe(1)
  const end = play(one)
  expect(end.score).toMatchObject({
    runs: 8,
    wickets: 0,
    overs: '1.0',
    runsNeeded: 157,
    ballsRemaining: 114,
    predictionWindow: { over: 2 },
  })
  expect(end).toMatchObject({ over: 1, complete: true, total: 8, remaining: 0 })
  expect(end.balls.map(deliveryLabel)).toEqual(['0.1', '0.1', '0.2', '0.3', '0.4', '0.5', '0.6'])
  const extra = play(wide)
  expect(extra).toMatchObject({
    over: 2,
    complete: false,
    total: 1,
    remaining: 6,
    score: { overs: '1.0', predictionWindow: { over: 3 } },
  })
  expect(extra.balls.map(deliveryLabel)).toEqual(['1.1'])
  expect(play(dot).balls.map(deliveryLabel)).toEqual(['1.1', '1.1'])
})
it('keeps the free hit and the full ten-run ninth over with a wide and no-ball', () => {
  const play = innings()
  const two = { kind: 'bat', completedRuns: 2 } as const
  play(...Array(17).fill(four), two, wicket, ...Array(29).fill(dot))
  const before = play(wicket, one, one, two, wide, dot, noBall)
  expect(before.score).toMatchObject({ overs: '8.5', runs: 76, wickets: 2, freeHit: true })
  const end = play(four)
  expect(end).toMatchObject({
    over: 9,
    total: 10,
    complete: true,
    last: { freeHit: true },
    score: { overs: '9.0', runs: 80, wickets: 2 },
  })
  expect(end.balls.map((b) => b.eventLabel)).toEqual(['W', '1', '1', '2', '1Wd', '0', '1Nb', '4'])
  expect(end.balls.map(deliveryLabel)).toEqual([
    '8.1',
    '8.2',
    '8.3',
    '8.4',
    '8.5',
    '8.5',
    '8.6',
    '8.6',
  ])
  const next = play(noBall)
  expect(next).toMatchObject({ over: 10, total: 1, complete: false, score: { freeHit: true } })
  expect(next.balls.map(deliveryLabel)).toEqual(['9.1'])
  expect(play(dot).last.freeHit).toBe(true)
})
it('clears a winning extra on rollover and leaves new prediction windows untouched', () => {
  const play = innings()
  const boundary = play(...Array(24).fill(dot))
  expect(boundary.score.predictionWindow?.over).toBe(5)
  expect(play(dot).score.predictionWindow?.over).toBe(6)
  play(...Array(95).fill(dot))
  const won = play(wide)
  expect(won.last.gameEnded).toBe(true)
  expect(won.score.gameId).toBe(2)
  expect(won.balls).toEqual([])
  expect(play(dot).balls.map(deliveryLabel)).toEqual(['0.1'])
})
