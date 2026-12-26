import assert from 'node:assert/strict'
import { liveScoreFromSnapshot, publicBall } from '@krikbuzz/shared'
import { cloudflare } from '../../server/src/cloudflare.js'
import { compactCommentary } from '../../server/src/commentary-prompt.js'
import { generateDelivery, seedGenerator } from '../../server/src/cricket/generator.js'
import { playDelivery, startGame } from '../../server/src/cricket/game.js'
import { activeScore } from '../../server/src/public-score.js'

// Size the exact serialized request without a tokenizer, credentials or a network transport.
const adapter = cloudflare('a'.repeat(32), 'fixture', async () => {
  throw new Error('Sizing must never invoke a provider')
})
const sizes = new Map<string, number[]>()
function record(label: string, units: number) {
  const group = sizes.get(label) ?? []
  group.push(units)
  sizes.set(label, group)
}

let seq = 0
for (let seed = 1; seed <= 100; seed++) {
  let game = startGame(seed)
  let rng = seedGenerator(seed)
  while (!game.result) {
    const generated = generateDelivery(game.current, rng)
    rng = generated.state
    const { delivery, state, overEnded, inningsEnded } = playDelivery(
      game,
      game.current.innings,
      generated.outcome,
    )
    game = state
    const ball = publicBall.parse({
      ...delivery,
      matchId: 'demo',
      type: 'ball',
      seq: ++seq,
      overs: delivery.score.overs,
      overEnded,
      inningsEnded,
      gameEnded: !!game.result,
      result: null,
      ...(!game.result && { after: liveScoreFromSnapshot(activeScore(game, 'live')) }),
      createdAt: new Date(0).toISOString(),
      commentary: null,
      commentaryStatus: 'pending',
    })
    const { prompt } = compactCommentary(ball, 16)
    const { reserved } = adapter.prepare(prompt)
    if (seq <= 120) record('opening sample', reserved)
    record('all', reserved)
    record(ball.innings === 1 ? 'first innings' : 'chase', reserved)
    if (ball.extrasType) record(ball.extrasType, reserved)
    if (ball.wicketType) record(ball.wicketType, reserved)
    if (ball.freeHit) record('free hit', reserved)
    if (ball.gameEnded) record('result', reserved)
  }
}
for (const [group, values] of sizes) {
  values.sort((a, b) => a - b)
  const count = values.length
  const mean = values.reduce((sum, n) => sum + n, 0) / count
  const max = values[count - 1]!
  console.log({ group, count, mean: Number(mean.toFixed(2)), max })
  assert(max <= 1200, 'Check evaluation reservation guard for ' + group)
}
