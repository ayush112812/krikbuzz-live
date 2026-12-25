import { expect, it } from 'vitest'
import { publicBall } from '@krikbuzz/shared'
import { advanceCards } from '../../client/src/cards.js'
import { startGame, playDelivery, nextGame } from '../../server/src/cricket/game.js'
import { generateDelivery, seedGenerator } from '../../server/src/cricket/generator.js'
import { activeScore } from '../../server/src/public-score.js'

it('matches both full snapshot cards after each attempt across innings and game changes', () => {
  let game = startGame()
  let generator = seedGenerator(1)
  const cards = () => activeScore(game, 'live').scorecard.innings
  let visible = cards()
  for (let seq = 1; seq <= 270; seq++) {
    const generated = generateDelivery(game.current, generator)
    generator = generated.state
    const { delivery, state, overEnded, inningsEnded } = playDelivery(
      game,
      game.current.innings,
      generated.outcome,
    )
    const ball = publicBall.parse({
      ...delivery,
      overs: delivery.score.overs,
      seq,
      type: 'ball',
      matchId: 'demo',
      overEnded,
      inningsEnded,
      gameEnded: !!state.result,
      result: null,
      createdAt: new Date().toISOString(),
      commentary: null,
      commentaryStatus: 'pending',
    })
    visible = advanceCards(visible, ball)
    game = state.result ? nextGame(state) : state
    expect(visible).toEqual(cards())
  }
  expect(game.gameId).toBe(2)
})
