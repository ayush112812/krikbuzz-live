import { publicBall } from '@krikbuzz/shared'
import type { Outcome } from '../../server/src/cricket/delivery.js'
import { playDelivery, startGame } from '../../server/src/cricket/game.js'

export function example(outcome: Outcome) {
  const { delivery, overEnded, inningsEnded } = playDelivery(startGame(), 1, outcome)
  return publicBall.parse({
    ...delivery,
    overEnded,
    inningsEnded,
    overs: delivery.score.overs,
    type: 'ball',
    matchId: 'demo',
    seq: 1,
    gameEnded: false,
    result: null,
    createdAt: new Date(0).toISOString(),
    commentary: null,
    commentaryStatus: 'pending',
  })
}
