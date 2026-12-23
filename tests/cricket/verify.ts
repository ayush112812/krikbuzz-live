import assert from 'node:assert/strict'
import {
  generateDelivery,
  seedGenerator,
  type GeneratorState,
} from '../../server/src/cricket/generator.js'
import { startGame, playDelivery, type Ball, type Game } from '../../server/src/cricket/game.js'
import type { Innings } from '../../server/src/cricket/scorecard.js'

function sum(balls: Ball[], value: (ball: Ball) => number) {
  return balls.reduce((total, ball) => total + value(ball), 0)
}

// Reconstruct the final card from the delivery log, independently of incremental updates.
function reconcile(card: Innings, balls: Ball[]) {
  assert.equal(card.crease, null)
  assert.equal(card.deliveries, balls.length)
  assert.equal(
    card.runs,
    sum(balls, (b) => b.totalRuns),
  )
  assert.equal(card.legalBalls, balls.filter((b) => b.isLegal).length)
  assert.equal(card.wickets, balls.filter((b) => b.isWicket).length)
  assert.equal(card.wickets, card.fallOfWickets.length)
  assert.equal(new Set(card.batting.map((b) => b.player)).size, card.batting.length)
  assert.equal(new Set(card.fallOfWickets.map((w) => w.player)).size, card.wickets)
  assert.equal(
    card.bowling.reduce((n, b) => n + b.runs, 0),
    sum(balls, charged),
  )
  assert.equal(
    card.runs,
    card.batting.reduce((n, b) => n + b.runs, 0) +
      Object.values(card.extras).reduce((a, b) => a + b),
  )
  for (const [type, count] of Object.entries(card.extras))
    assert.equal(
      count,
      sum(
        balls.filter((b) => b.extrasType === type),
        (b) => b.extrasRuns,
      ),
    )
  for (const batter of card.batting) {
    const faced = balls.filter((b) => b.batter === batter.player && b.extrasType !== 'wide')
    assert.equal(
      batter.runs,
      sum(faced, (b) => b.runsBat),
    )
    assert.equal(batter.ballsFaced, faced.length)
    assert.equal(
      batter.fours,
      faced.filter((b) => b.boundaryAllowance === 4 && b.runsBat === 4).length,
    )
    assert.equal(batter.sixes, faced.filter((b) => b.runsBat === 6).length)
  }
  for (const bowler of card.bowling) {
    const bowled = balls.filter((b) => b.bowler === bowler.player)
    const legal = bowled.filter((b) => b.isLegal).length
    assert.equal(bowler.legalBalls, legal)
    assert(legal <= 24 && new Set(bowled.map((b) => b.over)).size <= 4)
    assert.equal(bowler.runs, sum(bowled, charged))
    assert.equal(
      bowler.wickets,
      bowled.filter((b) => b.isWicket && b.wicketType !== 'runOut').length,
    )
    assert.equal(bowler.wides, bowled.filter((b) => b.extrasType === 'wide').length)
    assert.equal(bowler.noBalls, bowled.filter((b) => b.extrasType === 'noBall').length)
  }
  for (const [index, over] of card.overTotals.entries()) {
    const attempts = balls.filter((b) => b.over === index + 1)
    assert(attempts.length > 0 && attempts.every((b) => b.bowler === over.bowler))
    assert.notEqual(over.bowler, card.overTotals[index - 1]?.bowler)
    if (index + 1 < card.overTotals.length)
      assert.equal(attempts.filter((b) => b.isLegal).length, 6)
    assert.equal(
      over.runs,
      sum(attempts, (b) => b.totalRuns),
    )
    assert.equal(over.conceded, sum(attempts, charged))
  }
}

function charged(b: Ball) {
  return b.extrasType === 'bye' || b.extrasType === 'legBye' ? 0 : b.totalRuns
}

function verifyBall(before: Innings, step: ReturnType<typeof playDelivery>) {
  const { state, delivery: ball, overEnded, inningsEnded } = step
  const after = state.current.innings === before.innings ? state.current : state.firstInnings!
  assert.equal(ball.innings, before.innings)
  assert.equal(ball.delivery, before.deliveries + 1)
  assert.equal(ball.over, Math.floor(before.legalBalls / 6) + 1)
  assert(ball.over >= 1 && ball.over <= 20)
  assert.equal(ball.batter, before.crease?.striker)
  assert.equal(ball.nonStriker, before.crease?.nonStriker)
  assert.equal(ball.bowler, before.crease?.bowler)
  assert(state.roster[before.bowlingTeam].includes(ball.bowler))
  assert(state.roster[before.battingTeam].includes(ball.batter))
  assert(state.roster[before.battingTeam].includes(ball.nonStriker))
  assert.notEqual(ball.batter, ball.nonStriker)
  assert(
    !before.fallOfWickets.some((w) => w.player === ball.batter || w.player === ball.nonStriker),
  )
  assert.equal(ball.isLegal, ball.extrasType !== 'wide' && ball.extrasType !== 'noBall')
  assert.equal(ball.totalRuns, ball.runsBat + ball.extrasRuns)
  assert.equal(ball.bowlerRuns, charged(ball))
  assert.equal(ball.bowlerWicket, ball.isWicket && ball.wicketType !== 'runOut')
  assert(!ball.isWicket || (ball.isLegal && (!before.freeHit || ball.wicketType === 'runOut')))
  for (const n of [
    ball.completedRuns,
    ball.runsBat,
    ball.extrasRuns,
    after.runs,
    after.wickets,
    after.legalBalls,
  ])
    assert(Number.isSafeInteger(n) && n >= 0)
  assert(after.legalBalls <= 120 && after.wickets <= 10 && after.batting.length <= 11)
  assert.equal(after.legalBalls, before.legalBalls + Number(ball.isLegal))
  assert.equal(after.runs, before.runs + ball.totalRuns)
  assert.equal(after.wickets, before.wickets + Number(ball.isWicket))
  assert.equal(ball.score.runs, after.runs)
  assert.equal(ball.score.wickets, after.wickets)
  assert.equal(ball.score.legalBalls, after.legalBalls)
  assert(Number.isFinite(ball.score.runRate))
  assert.equal(ball.freeHit, before.freeHit)
  if (after.crease) {
    assert.equal(
      after.freeHit,
      ball.extrasType === 'noBall' || (ball.extrasType === 'wide' && before.freeHit),
    )
    const ends = [ball.batter, ball.nonStriker]
    if (ball.isWicket) {
      const index = ball.dismissedEnd === 'striker' ? 0 : 1
      assert.equal(ends[index], ball.dismissedPlayer)
      ends[index] = state.roster[before.battingTeam][before.batting.length]!
    }
    const flip = ((ball.completedRuns % 2) + Number(overEnded)) % 2
    assert.equal(after.crease.striker, ends[flip])
    assert.equal(after.crease.nonStriker, ends[1 - flip])
  }
  assert.equal(overEnded, ball.isLegal && before.legalBalls % 6 === 5)
  assert.equal(after.overStarted, !overEnded)
  assert.equal(after.overTotals.length, ball.over)
  const won = after.target !== null && after.runs >= after.target
  assert.equal(inningsEnded, won || after.wickets === 10 || after.legalBalls === 120)
  assert.equal(inningsEnded, after.crease === null)
  if (won && after.runs > after.target!) assert(ball.boundaryAllowance > 0)
  return after
}

function advance(game: Game, rng: GeneratorState) {
  const generated = generateDelivery(game.current, rng)
  return { ...playDelivery(game, game.current.innings, generated.outcome), rng: generated.state }
}

function verifyGame(seed: number) {
  let game = startGame()
  let rng = seedGenerator(seed)
  let replay = { game: startGame(), rng: seedGenerator(seed) }
  let balls: Ball[] = []
  let deliveries = 0
  let illegal = 0
  while (!game.result) {
    assert(deliveries < 720, 'Exceeded two illegal deliveries per legal ball')
    const step = advance(game, rng)
    const other = advance(replay.game, replay.rng)
    assert.deepEqual(other.delivery, step.delivery)
    assert.deepEqual(other.rng, step.rng)
    replay = { game: other.state, rng: other.rng }
    // Persist both states together and continue the comparison after the restart.
    if (deliveries === 12 || (step.inningsEnded && game.current.innings === 1))
      replay = JSON.parse(JSON.stringify(replay))
    deliveries++
    illegal = step.delivery.isLegal ? 0 : illegal + 1
    assert(illegal <= 2)
    assert.equal(step.rng.consecutiveIllegal, illegal)
    balls.push(step.delivery)
    const after = verifyBall(game.current, step)
    game = step.state
    rng = step.rng
    if (step.inningsEnded) {
      reconcile(after, balls)
      assert.throws(() => playDelivery(game, after.innings, { kind: 'bat', completedRuns: 0 }))
      if (after.innings === 1) {
        assert.equal(game.current.target, after.runs + 1)
        assert.equal(game.current.deliveries, 0)
        assert.equal(game.result, null)
        balls = []
      } else assert(game.result)
    } else assert.equal(game.result, null)
  }
  assert.deepEqual(replay.game, game)
  const first = game.firstInnings!
  const second = game.current
  if (first.runs === second.runs) assert.deepEqual(game.result, { by: 'tie' })
  else if (first.runs > second.runs)
    assert.deepEqual(game.result, { by: 'runs', winner: 'Coast', margin: first.runs - second.runs })
  else
    assert.deepEqual(game.result, { by: 'wickets', winner: 'Hills', margin: 10 - second.wickets })
  return { deliveries, by: game.result.by, firstRuns: first.runs }
}

const started = performance.now()
const results = { runs: 0, wickets: 0, tie: 0 }
let deliveries = 0
let firstRuns = 0
const games = 1000
for (let seed = 1; seed <= games; seed++) {
  try {
    const game = verifyGame(seed)
    results[game.by]++
    deliveries += game.deliveries
    firstRuns += game.firstRuns
  } catch (cause) {
    throw new Error('Cricket invariant failed for seed ' + seed, { cause })
  }
}
console.log({
  seeds: [1, games],
  games,
  deliveries,
  results,
  meanFirstInnings: firstRuns / games,
  elapsedMs: Math.round(performance.now() - started),
})
