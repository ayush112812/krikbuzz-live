import { expect, type Page } from '@playwright/test'
import { liveScoreFromSnapshot, publicBall, type PublicBall } from '@krikbuzz/shared'
import { playDelivery, startGame } from '../server/src/cricket/game.js'
import type { Outcome } from '../server/src/cricket/delivery.js'
import { activeScore } from '../server/src/public-score.js'

export const dot = { kind: 'bat', completedRuns: 0 } as const
export const one = { kind: 'bat', completedRuns: 1 } as const
export const two = { kind: 'bat', completedRuns: 2 } as const
export const four = { kind: 'bat', boundary: 4 } as const
export const six = { kind: 'bat', boundary: 6 } as const
export const wide = { kind: 'wide', completedRuns: 0 } as const
export const noBall = { kind: 'noBall', completedRuns: 0 } as const
export const wicket = { kind: 'wicket', dismissal: 'caught' } as const

// Drive the same score projection as the live writer. The scores leading up
// to the over are synthetic. Sequence values never determine legal positions.
export function match(
  gameId: number,
  firstSeq: number,
  events: Outcome[],
  at = new Date().toISOString(),
) {
  let game = startGame(gameId)
  const recentBalls: PublicBall[] = []
  for (const event of events) {
    const { state, delivery, overEnded, inningsEnded } = playDelivery(
      game,
      game.current.innings,
      event,
    )
    game = state
    recentBalls.push(
      publicBall.parse({
        ...delivery,
        type: 'ball',
        matchId: 'demo',
        seq: firstSeq + recentBalls.length,
        overs: delivery.score.overs,
        createdAt: at,
        overEnded,
        inningsEnded,
        gameEnded: false,
        result: null,
        commentaryStatus: 'pending',
        commentary: null,
      }),
    )
  }
  const last = recentBalls.at(-1)!
  return {
    ...activeScore(game, 'live'),
    id: 'demo',
    status: 'live',
    title: 'Coast vs Hills',
    previousResult: { gameId: gameId - 1, result: 'Coast won by 7 runs' },
    latestSeq: last.seq,
    lastBallAt: last.createdAt,
    recentBalls: recentBalls.slice(-24),
  }
}

export async function openMatch(page: Page, snapshot: ReturnType<typeof match>) {
  await page.route('**/api/matches', (route) => route.fulfill({ json: { matches: [snapshot] } }))
  await page.route('**/api/matches/demo/commentary*', (route) => route.fulfill({ json: [] }))
  let deliver!: (next: typeof snapshot) => void
  await page.routeWebSocket(/\/ws\?/, (socket) => {
    socket.send(JSON.stringify({ type: 'ready', matchId: 'demo', through: snapshot.latestSeq }))
    deliver = (next) =>
      socket.send(
        JSON.stringify({ ...next.recentBalls.at(-1), after: liveScoreFromSnapshot(next) }),
      )
  })
  await page.goto('/')
  await expect(page.getByLabel('Match connection')).toHaveText('Live')
  return (next: typeof snapshot) => deliver(next)
}

export const overThree: Outcome[] = [
  ...Array(7).fill(four),
  two,
  one,
  ...Array(3).fill(dot),
  two,
  one,
  one,
  { kind: 'noBall', boundary: 4 },
  six,
  wicket,
]
