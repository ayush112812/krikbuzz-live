import { expect, it } from 'vitest'
import {
  generateDelivery,
  seedGenerator,
  type GeneratorState,
} from '../../server/src/cricket/generator.js'
import { playDelivery, startGame, type Ball, type Game } from '../../server/src/cricket/game.js'

function simulate(seed: number, restartAt?: number) {
  let game = startGame()
  let rng = seedGenerator(seed)
  const balls: Ball[] = []
  while (!game.result) {
    if (balls.length >= 720) throw new Error('Game failed to terminate')
    if (balls.length === restartAt) {
      const saved = JSON.stringify({ game, rng })
      const restored: { game: Game; rng: GeneratorState } = JSON.parse(saved)
      game = restored.game
      rng = restored.rng
    }
    const generated = generateDelivery(game.current, rng)
    const step = playDelivery(game, game.current.innings, generated.outcome)
    balls.push(step.delivery)
    game = step.state
    rng = generated.state
  }
  return { balls, game, rng }
}

it('reproduces every delivery and the final result from the same seed', () => {
  const run = simulate(0)
  expect(simulate(0)).toEqual(run)
  expect(simulate(1).balls).not.toEqual(run.balls)
  expect(() => generateDelivery(run.game.current, run.rng)).toThrow(/complete/)
})

it('resumes the full score and random stream from JSON during the chase', () => {
  const run = simulate(0xffffffff)
  const chaseStart = run.balls.findIndex((b) => b.innings === 2)
  expect(chaseStart).toBeGreaterThan(0)
  expect(simulate(0xffffffff, chaseStart + 5)).toEqual(run)
})

it('persists the two-illegal limit even when the next draw would be a third wide', () => {
  const run = simulate(11072, 2)
  expect(run.balls.slice(0, 3).map((b) => b.extrasType)).toEqual(['wide', 'wide', null])
  expect(run.balls[2]?.isLegal).toBe(true)
  expect(run).toEqual(simulate(11072))
})

it('rejects invalid seeds and corrupted generator state', () => {
  for (const seed of [-1, 0.5, 2 ** 32, NaN]) expect(() => seedGenerator(seed)).toThrow()
  const { current } = startGame()
  expect(() => generateDelivery(current, { word: -1, consecutiveIllegal: 0 })).toThrow()
  expect(() => generateDelivery(current, { word: 1, consecutiveIllegal: 3 })).toThrow()
})
