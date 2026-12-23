import { isDeepStrictEqual } from 'node:util'
import { inningsState } from '@krikbuzz/shared'
import { z } from 'zod'
import { startGame, type Game } from './cricket/game.js'
import { matchesDrawCount, seedGenerator, type GeneratorState } from './cricket/generator.js'
import { bowlingOrder, demoRoster } from './cricket/roster.js'
import type { Innings } from './cricket/scorecard.js'
import type { games, matches } from './schema.js'

const word = z.int().min(0).max(0xffffffff)
const checkpoint = z.strictObject({
  version: z.literal(1),
  gameId: z.int().positive(),
  seed: word,
  firstInnings: inningsState.nullable(),
  current: inningsState,
  generator: z.strictObject({
    word,
    consecutiveIllegal: z.int().min(0).max(2),
  }),
})

// This exact, unplayed scorecard was written by the original seed command.
const originalSeed = {
  innings: [
    {
      battingTeam: 'Coast',
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      batting: [],
      bowling: [],
      extras: 0,
    },
  ],
}

export class CheckpointError extends Error {
  readonly section: string
  constructor(section = 'match') {
    super('Invalid match checkpoint')
    this.section = section
  }
}

export function matchColumns(game: Game, seed: number, generator: GeneratorState) {
  const { gameId, current, firstInnings } = game
  if (!current.crease || game.result) throw new CheckpointError()
  return {
    currentGameId: gameId,
    innings: current.innings,
    battingTeam: current.battingTeam,
    bowlingTeam: current.bowlingTeam,
    runs: current.runs,
    wickets: current.wickets,
    legalBalls: current.legalBalls,
    overStarted: current.overStarted,
    target: current.target,
    ...current.crease,
    scorecard: { version: 1, gameId, firstInnings, current, seed, generator } as const,
  }
}

function checkCard(card: Innings, finished: boolean) {
  const {
    innings,
    battingTeam,
    bowlingTeam,
    legalBalls,
    runs,
    wickets,
    extras,
    batting,
    bowling,
    crease,
  } = card
  const order = bowlingOrder(demoRoster[bowlingTeam])
  const overs = Math.floor(legalBalls / 6)
  if (
    battingTeam !== (innings === 1 ? 'Coast' : 'Hills') ||
    bowlingTeam === battingTeam ||
    finished !== (crease === null) ||
    finished !== (legalBalls === 120 || wickets === 10) ||
    (finished && card.freeHit)
  )
    throw new CheckpointError('innings')

  const out = new Set(card.fallOfWickets.map((w) => w.player))
  const batRuns = batting.reduce((n, b) => n + b.runs, 0)
  const extraRuns = Object.values(extras).reduce((a, b) => a + b)
  if (
    wickets !== out.size ||
    wickets !== card.fallOfWickets.length ||
    runs !== batRuns + extraRuns ||
    batting.some((b, i) => b.player !== demoRoster[battingTeam][i]) ||
    card.fallOfWickets.some((w) => !batting.some((b) => b.player === w.player))
  )
    throw new CheckpointError('batting')
  if (crease) {
    const active = batting.filter((b) => !out.has(b.player)).map((b) => b.player)
    if (
      active.length !== 2 ||
      !active.includes(crease.striker) ||
      !active.includes(crease.nonStriker) ||
      crease.striker === crease.nonStriker ||
      crease.bowler !== order[overs % order.length]
    )
      throw new CheckpointError('crease')
  }

  const wides = bowling.reduce((n, b) => n + b.wides, 0)
  const noBalls = bowling.reduce((n, b) => n + b.noBalls, 0)
  const conceded = runs - extras.bye - extras.legBye
  if (
    wides > extras.wide ||
    noBalls !== extras.noBall ||
    card.deliveries !== legalBalls + wides + noBalls ||
    card.deliveries !== batting.reduce((n, b) => n + b.ballsFaced, 0) + wides ||
    bowling.some((b, i) => b.player !== order[i]) ||
    bowling.reduce((n, b) => n + b.legalBalls, 0) !== legalBalls ||
    bowling.reduce((n, b) => n + b.runs, 0) !== conceded ||
    bowling.reduce((n, b) => n + b.wickets, 0) !==
      card.fallOfWickets.filter((w) => w.wicketType !== 'runOut').length
  )
    throw new CheckpointError('bowling')
  if (
    card.overTotals.length !== overs + Number(card.overStarted) ||
    (!card.overStarted && legalBalls % 6 !== 0) ||
    card.overTotals.some((o, i) => o.bowler !== order[i % order.length]) ||
    card.overTotals.reduce((n, o) => n + o.runs, 0) !== runs ||
    card.overTotals.reduce((n, o) => n + o.conceded, 0) !== conceded
  )
    throw new CheckpointError('overs')
}

export function restoreMatch(row: typeof matches.$inferSelect, stored: typeof games.$inferSelect) {
  const legacy =
    row.latestSeq === 0 && row.currentGameId === 1 && isDeepStrictEqual(row.scorecard, originalSeed)
  // A pre-checkpoint seed has no random stream yet. Its persisted creation time is stable on retries.
  const legacySeed = stored.startedAt.getTime() >>> 0
  const parsed = checkpoint.safeParse(
    legacy
      ? matchColumns(startGame(), legacySeed, seedGenerator(legacySeed)).scorecard
      : row.scorecard,
  )
  if (!parsed.success) throw new CheckpointError('format')
  const { gameId, current, firstInnings, seed, generator } = parsed.data
  const deliveries = current.deliveries + (firstInnings?.deliveries ?? 0)
  if (
    !matchesDrawCount(generator.word, seed, deliveries) ||
    generator.consecutiveIllegal > current.deliveries - current.legalBalls ||
    (generator.consecutiveIllegal > 0 && !current.overStarted) ||
    (current.freeHit && generator.consecutiveIllegal === 0)
  )
    throw new CheckpointError('generator')
  if (
    current.innings !== (firstInnings ? 2 : 1) ||
    (firstInnings && (firstInnings.innings !== 1 || firstInnings.target !== null)) ||
    current.target !== (firstInnings ? firstInnings.runs + 1 : null) ||
    (current.target !== null && current.runs >= current.target)
  )
    throw new CheckpointError('target')

  checkCard(current, false)
  if (firstInnings) checkCard(firstInnings, true)
  const game: Game = { gameId, current, firstInnings, roster: demoRoster, result: null }
  const columns = matchColumns(game, seed, generator)
  for (const key of Object.keys(columns) as (keyof typeof columns)[]) {
    if (key !== 'scorecard' && columns[key] !== row[key]) throw new CheckpointError('match')
  }
  if (
    stored.matchId !== row.id ||
    stored.gameId !== gameId ||
    stored.endSeq !== null ||
    stored.endedAt !== null ||
    stored.result !== null ||
    !isDeepStrictEqual(stored.roster, game.roster) ||
    !isDeepStrictEqual(
      stored.scorecard,
      firstInnings ? { firstInnings, secondInnings: null } : null,
    ) ||
    (row.latestSeq === 0) !== (row.lastBallAt === null) ||
    stored.startSeq + deliveries !== row.latestSeq + 1 ||
    stored.firstRuns !== (firstInnings ?? current).runs ||
    stored.firstWickets !== (firstInnings ?? current).wickets ||
    stored.secondRuns !== (firstInnings ? current.runs : 0) ||
    stored.secondWickets !== (firstInnings ? current.wickets : 0)
  )
    throw new CheckpointError('game')
  return { game, seed, generator }
}
