import { describe, expect, it } from 'vitest'
import { bucketForRuns, predictionPoints, predictionWindow } from '@krikbuzz/shared'
import { playDelivery, nextGame, startGame, type Game } from '../../server/src/cricket/game.js'
import type { Outcome } from '../../server/src/cricket/delivery.js'
import { demoRoster } from '../../server/src/cricket/roster.js'
import { overs, score, scorecard } from '../../server/src/cricket/scorecard.js'

const bat = (completedRuns: number): Outcome => ({ kind: 'bat', completedRuns })
const dot = bat(0)
const wide = { kind: 'wide', completedRuns: 0 } as const
const noBall = { kind: 'noBall', completedRuns: 0 } as const
const caught = { kind: 'wicket', dismissal: 'caught' } as const
const four = { kind: 'bat', boundary: 4 } as const
const six = { kind: 'bat', boundary: 6 } as const

function play(game: Game, ...balls: Outcome[]) {
  return balls.reduce((state, ball) => playDelivery(state, state.current.innings, ball).state, game)
}

function repeat(count: number, ball: Outcome = dot): Outcome[] {
  return Array(count).fill(ball)
}

function windowFor(game: Game) {
  return predictionWindow({
    ...game.current,
    gameId: game.gameId,
    status: game.result ? 'complete' : 'live',
    inningsEnded: game.current.crease === null,
  })
}

describe('delivery accounting', () => {
  it('reproduces the hand-calculated over with a wide and a no-ball single', () => {
    const game = play(
      startGame(),
      wide,
      { ...noBall, completedRuns: 1 },
      four,
      dot,
      bat(1),
      bat(2),
      dot,
      bat(1),
    )
    const card = scorecard(game.current)
    expect(card).toMatchObject({
      runs: 11,
      wickets: 0,
      deliveries: 8,
      legalBalls: 6,
      overs: '1.0',
      runRate: 11,
      completedOvers: 1,
      currentOver: 2,
      overStarted: false,
      extras: { wide: 1, noBall: 1, bye: 0, legBye: 0 },
      overTotals: [{ bowler: 'S. Khan', runs: 11, conceded: 11 }],
      partnership: { runs: 11, legalBalls: 6 },
      batting: [
        { player: 'A. Rao', runs: 4, ballsFaced: 4, strikeRate: 100, fours: 0, sixes: 0 },
        { player: 'P. Das', runs: 5, ballsFaced: 3, fours: 1, sixes: 0 },
      ],
      crease: { striker: 'A. Rao', nonStriker: 'P. Das', bowler: 'A. Paul' },
    })
    expect(card.runRate.toFixed(2)).toBe('11.00')
    expect(card.bowling[0]).toMatchObject({
      legalBalls: 6,
      overs: '1.0',
      runs: 11,
      economy: 11,
      wickets: 0,
      wides: 1,
      noBalls: 1,
    })
    expect(playDelivery(game, 1, dot).delivery.batter).toBe('A. Rao')
  })

  it.each([
    [dot, 0, 0, 0, 0, 'A. Rao'],
    [bat(1), 1, 0, 1, 0, 'P. Das'],
    [bat(2), 2, 0, 2, 0, 'A. Rao'],
    [bat(3), 3, 0, 3, 0, 'P. Das'],
    [bat(4), 4, 0, 4, 0, 'A. Rao'],
    [four, 4, 0, 0, 4, 'A. Rao'],
    [six, 6, 0, 0, 6, 'A. Rao'],
    [wide, 0, 1, 0, 0, 'A. Rao'],
    [{ ...wide, completedRuns: 1 }, 0, 2, 1, 0, 'P. Das'],
    [{ kind: 'wide', boundary: 4 }, 0, 5, 0, 4, 'A. Rao'],
    [noBall, 0, 1, 0, 0, 'A. Rao'],
    [{ ...noBall, completedRuns: 1 }, 1, 1, 1, 0, 'P. Das'],
    [{ kind: 'noBall', boundary: 4 }, 4, 1, 0, 4, 'A. Rao'],
    [{ kind: 'noBall', boundary: 6 }, 6, 1, 0, 6, 'A. Rao'],
    [{ kind: 'bye', completedRuns: 1 }, 0, 1, 1, 0, 'P. Das'],
    [{ kind: 'legBye', boundary: 4 }, 0, 4, 0, 4, 'A. Rao'],
  ] as const)(
    'scores %j and moves the correct batter',
    (input, runsBat, extrasRuns, completedRuns, boundaryAllowance, striker) => {
      const initial = startGame()
      const { delivery, state } = playDelivery(initial, 1, input)
      expect(delivery).toMatchObject({
        runsBat,
        extrasRuns,
        completedRuns,
        boundaryAllowance,
        totalRuns: runsBat + extrasRuns,
        batter: 'A. Rao',
        nonStriker: 'P. Das',
        bowler: 'S. Khan',
        innings: 1,
        over: 1,
      })
      expect(state.current.crease?.striker).toBe(striker)
      expect(state.current.batting[0]).toMatchObject({
        fours: Number(boundaryAllowance === 4 && runsBat === 4),
        sixes: Number(boundaryAllowance === 6),
      })
      expect(initial).toEqual(startGame())
    },
  )

  it('counts legal byes and leg byes without charging a maiden over', () => {
    const state = play(
      startGame(),
      { kind: 'bye', completedRuns: 2 },
      { kind: 'legBye', boundary: 4 },
      ...repeat(4),
    )
    const card = scorecard(state.current)
    expect(card.extras).toEqual({ wide: 0, noBall: 0, bye: 2, legBye: 4 })
    expect(card.overTotals).toEqual([{ bowler: 'S. Khan', runs: 6, conceded: 0 }])
    expect(card.batting[0]).toMatchObject({ runs: 0, ballsFaced: 6, strikeRate: 0 })
    expect(card.bowling[0]).toMatchObject({ legalBalls: 6, runs: 0, maidens: 1, economy: 0 })
  })

  it('distinguishes repeated illegal deliveries at 0.0 and keeps rates finite', () => {
    const a = playDelivery(startGame(), 1, noBall)
    const b = playDelivery(a.state, 1, wide)
    expect(a.delivery).toMatchObject({
      delivery: 1,
      score: { overs: '0.0', runs: 1 },
      isLegal: false,
    })
    expect(b.delivery).toMatchObject({
      delivery: 2,
      score: { overs: '0.0', runs: 2, runRate: 0 },
      isLegal: false,
    })
    const card = scorecard(b.state.current)
    expect(card.bowling[0]?.economy).toBe(0)
    expect(card.batting[0]?.ballsFaced).toBe(1)
    expect(card.batting[1]?.strikeRate).toBe(0)
  })

  it.each([[-1], [1.5], [5], [NaN], [Infinity]])('rejects invalid runs %s', (runs) => {
    expect(() => play(startGame(), bat(runs))).toThrow()
  })

  it.each([
    { kind: 'wide', completedRuns: 0, dismissal: 'caught' },
    { kind: 'noBall', completedRuns: 1, dismissal: 'bowled' },
    { kind: 'bat', completedRuns: 1, boundary: 4 },
    { kind: 'wicket', dismissal: 'lbw', completedRuns: 1 },
    { kind: 'runOut' },
    { kind: 'bye', completedRuns: 0 },
    { kind: 'legBye', boundary: 6 },
    { kind: 'wicket', dismissal: 'unsupported' },
  ])('rejects malformed outcomes %j at runtime', (invalid) => {
    expect(() => play(startGame(), invalid as Outcome)).toThrow()
  })

  it('carries the free hit across illegal balls until a legal delivery', () => {
    const state = play(startGame(), noBall, wide, noBall, wide)
    expect(state.current.freeHit).toBe(true)
    for (const dismissal of ['bowled', 'caught', 'lbw'] as const)
      expect(() => play(state, { kind: 'wicket', dismissal })).toThrow(/free hit/)
    expect(playDelivery(state, 1, dot).delivery.freeHit).toBe(true)
    const after = play(state, dot, caught)
    expect(after.current.freeHit).toBe(false)
    expect(after.current.wickets).toBe(1)
  })

  it.each(['striker', 'nonStriker'] as const)(
    'replaces the run-out player at the %s end on a free hit',
    (end) => {
      const { state, delivery } = playDelivery(play(startGame(), noBall), 1, {
        kind: 'runOut',
        end,
      })
      expect(delivery).toMatchObject({
        dismissedPlayer: end === 'striker' ? 'A. Rao' : 'P. Das',
        dismissedEnd: end,
        wicketType: 'runOut',
        bowlerWicket: false,
        isWicket: true,
      })
      expect(state.current.crease?.[end]).toBe('I. Bose')
      expect(state.current.bowling[0]?.wickets).toBe(0)
      expect(state.current.freeHit).toBe(false)
      expect(state.current.fallOfWickets[0]).toMatchObject({ bowler: null, delivery: 2, runs: 1 })
      expect(scorecard(play(state, bat(2)).current).partnership).toEqual({ runs: 2, legalBalls: 1 })
    },
  )
})

describe('overs and innings', () => {
  it.each([
    [0, '0.0'],
    [5, '0.5'],
    [6, '1.0'],
    [11, '1.5'],
    [119, '19.5'],
    [120, '20.0'],
  ] as const)('displays %i balls as %s', (count, label) => expect(overs(count)).toBe(label))

  it('waits for a sixth legal ball and changes ends independently of an odd run', () => {
    const game = play(startGame(), ...repeat(5), wide, noBall)
    expect(score(game.current)).toMatchObject({ overs: '0.5', legalBalls: 5, runRate: 2.4 })
    const last = playDelivery(game, 1, bat(1))
    expect(last.overEnded).toBe(true)
    expect(last.delivery).toMatchObject({ over: 1, score: { overs: '1.0' } })
    expect(last.state.current.crease).toMatchObject({ striker: 'A. Rao', bowler: 'A. Paul' })
    expect(play(game, dot).current.crease?.striker).toBe('P. Das')
  })

  it.each(['caught', 'bowled', 'lbw'] as const)(
    'replaces the striker before changing ends for %s on ball six',
    (dismissal) => {
      const game = play(startGame(), ...repeat(5), { kind: 'wicket', dismissal })
      const card = scorecard(game.current)
      expect(card.crease).toMatchObject({ striker: 'P. Das', nonStriker: 'I. Bose' })
      expect(card.batting[0]).toMatchObject({
        status: 'out',
        dismissal: { wicketType: dismissal, bowler: 'S. Khan' },
      })
      expect(card.bowling[0]).toMatchObject({ wickets: 1, maidens: 1 })
      expect(card.fallOfWickets[0]).toMatchObject({ player: 'A. Rao', runs: 0, legalBalls: 6 })
    },
  )

  it('finishes at 120 legal balls with five distinct four-over spells and no extra batter', () => {
    const game = play(startGame(), wide, ...repeat(119), caught)
    const first = game.firstInnings!
    expect(first).toMatchObject({
      crease: null,
      legalBalls: 120,
      deliveries: 121,
      wickets: 1,
      runs: 1,
    })
    expect(first.batting).toHaveLength(2)
    expect(first.bowling.map((b) => b.legalBalls)).toEqual([24, 24, 24, 24, 24])
    expect(first.overTotals).toHaveLength(20)
    for (const [i, over] of first.overTotals.entries())
      expect(over.bowler).not.toBe(first.overTotals[i - 1]?.bowler)
    expect(game.current).toMatchObject({
      innings: 2,
      target: 2,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      overStarted: false,
      crease: { striker: 'L. Jain', nonStriker: 'S. Ali', bowler: 'T. Reddy' },
    })
    expect(() => playDelivery(game, 1, dot)).toThrow(/Inactive innings/)
    expect(play(game, dot).firstInnings).toEqual(first)
  })

  it('ends all out mid-over, keeps the last ball in the first innings and computes exact chase rates', () => {
    const before = play(startGame(), six, ...repeat(9, caught))
    const { state, delivery, inningsEnded, overEnded } = playDelivery(before, 1, caught)
    expect(inningsEnded).toBe(true)
    expect(overEnded).toBe(false)
    expect(delivery).toMatchObject({
      innings: 1,
      over: 2,
      score: { runs: 6, wickets: 10, overs: '1.5', target: null },
    })
    expect(state.firstInnings?.batting).toHaveLength(11)
    expect(state.firstInnings?.crease).toBeNull()
    expect(score(state.current)).toMatchObject({ target: 7, runsNeeded: 7, requiredRunRate: 0.35 })
    const chasing = play(state, bat(1))
    expect(score(chasing.current)).toMatchObject({
      ballsRemaining: 119,
      runsNeeded: 6,
      requiredRunRate: 36 / 119,
    })
    expect(play(chasing, ...repeat(10, caught)).result).toEqual({
      by: 'runs',
      winner: 'Coast',
      margin: 5,
    })
  })

  it.each([wide, noBall, { ...wide, completedRuns: 2 }, { kind: 'noBall', boundary: 6 }] as const)(
    'ends on a winning penalty before further scoring for %j',
    (ball) => {
      const game = play(startGame(), ...repeat(10, caught))
      const { state, delivery } = playDelivery(game, 2, ball)
      expect(state.result).toEqual({ by: 'wickets', winner: 'Hills', margin: 10 })
      expect(delivery).toMatchObject({
        runsBat: 0,
        extrasRuns: 1,
        completedRuns: 0,
        boundaryAllowance: 0,
        score: { runs: 1, legalBalls: 0, requiredRunRate: null, runsNeeded: 0 },
      })
      expect(() => playDelivery(state, 2, dot)).toThrow(/complete/)
    },
  )

  it('stops running at the target and awards winning boundaries in full', () => {
    const game = play(startGame(), bat(1), ...repeat(10, caught), caught)
    expect(playDelivery(game, 2, bat(3)).delivery).toMatchObject({ completedRuns: 2, runsBat: 2 })
    expect(play(game, six).current.runs).toBe(6)
    expect(play(game, { kind: 'noBall', boundary: 4 }).current.runs).toBe(5)
    expect(play(game, six).result).toEqual({ by: 'wickets', winner: 'Hills', margin: 9 })
  })

  it('distinguishes a tie from a final-ball win and prepares a separate game', () => {
    const game = play(startGame(7), ...repeat(239))
    expect(() => nextGame(game)).toThrow(/progress/)
    const tied = play(game, dot)
    expect(tied.result).toEqual({ by: 'tie' })
    expect(tied.current.legalBalls).toBe(120)
    expect(play(game, bat(1)).result).toEqual({ by: 'wickets', winner: 'Hills', margin: 10 })
    expect(nextGame(tied)).toEqual(startGame(8))
    expect(tied.result).toEqual({ by: 'tie' })
  })

  it('requires two full XIs and unique player identities', () => {
    expect(() => startGame(1, { ...demoRoster, Coast: demoRoster.Coast.slice(1) })).toThrow()
    expect(() => startGame(1, { ...demoRoster, Coast: demoRoster.Hills })).toThrow()
  })
})

describe('prediction policy', () => {
  it.each([wide, noBall, dot])(
    'locks over one on %j and opens only over two until it starts',
    (first) => {
      const game = startGame()
      expect(windowFor(game)).toEqual({ gameId: 1, innings: 1, over: 1 })
      const started = play(game, first)
      expect(windowFor(started)).toEqual({ gameId: 1, innings: 1, over: 2 })
      const between = play(started, ...repeat(6 - started.current.legalBalls))
      expect(windowFor(between)).toEqual({ gameId: 1, innings: 1, over: 2 })
      expect(windowFor(play(between, wide))?.over).toBe(3)
    },
  )

  it('closes during over 20 and reopens only for a prepared innings or game', () => {
    const game = play(startGame(), ...repeat(114))
    expect(windowFor(game)?.over).toBe(20)
    expect(windowFor(play(game, wide))).toBeNull()
    expect(windowFor(play(game, dot))).toBeNull()
    const chase = play(game, ...repeat(6))
    expect(windowFor(chase)).toEqual({ gameId: 1, innings: 2, over: 1 })
    const done = play(chase, wide)
    expect(windowFor(done)).toBeNull()
    expect(windowFor(nextGame(done))).toEqual({ gameId: 2, innings: 1, over: 1 })
    expect(
      predictionWindow({ ...game.current, status: 'live', gameId: 1, inningsEnded: true }),
    ).toBeNull()
  })

  it.each([
    [0, '0-5'],
    [5, '0-5'],
    [6, '6-10'],
    [10, '6-10'],
    [11, '11+'],
  ] as const)('maps %i to %s', (runs, bucket) => {
    expect(bucketForRuns(runs)).toBe(bucket)
  })

  it.each([
    ['0-5', '0-5', 10],
    ['0-5', '6-10', 3],
    ['0-5', '11+', 0],
    ['6-10', '0-5', 3],
    ['6-10', '6-10', 10],
    ['6-10', '11+', 3],
    ['11+', '0-5', 0],
    ['11+', '6-10', 3],
    ['11+', '11+', 10],
  ] as const)('scores %s against %s as %i', (pick, actual, points) => {
    expect(predictionPoints(pick, actual)).toBe(points)
  })
})
