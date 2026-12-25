import type { PublicBall } from './matches.js'
import { bowlingOrder, type Roster, type Team } from './roster.js'

type Wicket = NonNullable<PublicBall['wicketType']>
type Figures = Pick<
  PublicBall,
  | 'isLegal'
  | 'totalRuns'
  | 'isWicket'
  | 'extrasType'
  | 'extrasRuns'
  | 'bowlerRuns'
  | 'bowlerWicket'
  | 'runsBat'
  | 'boundaryAllowance'
  | 'dismissedEnd'
  | 'wicketType'
  | 'completedRuns'
>

export const ballsPerInnings = 120

export function overs(legalBalls: number) {
  if (!Number.isSafeInteger(legalBalls) || legalBalls < 0)
    throw new RangeError('Invalid legal balls')
  return Math.floor(legalBalls / 6) + '.' + (legalBalls % 6)
}

function rate(runs: number, balls: number, scale = 6) {
  return balls === 0 ? 0 : (runs * scale) / balls
}

function newBatter(player: string) {
  return { player, runs: 0, ballsFaced: 0, fours: 0, sixes: 0 }
}

type Fall = {
  player: string
  wicketType: Wicket
  bowler: string | null
  delivery: number
  runs: number
  legalBalls: number
}

type Crease = { striker: string; nonStriker: string; bowler: string }
export type Innings = ReturnType<typeof startInnings>

export function startInnings(roster: Roster, target: number | null) {
  const battingTeam: Team = target === null ? 'Coast' : 'Hills'
  const bowlingTeam: Team = target === null ? 'Hills' : 'Coast'
  const [striker, nonStriker] = roster[battingTeam]
  const bowling = bowlingOrder(roster[bowlingTeam]).map((player) => ({
    player,
    legalBalls: 0,
    runs: 0,
    wickets: 0,
    wides: 0,
    noBalls: 0,
    maidens: 0,
  }))
  return {
    innings: target === null ? (1 as const) : (2 as const),
    battingTeam,
    bowlingTeam,
    target,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    deliveries: 0,
    overStarted: false,
    freeHit: false,
    crease: {
      striker: striker!,
      nonStriker: nonStriker!,
      bowler: bowling[0]!.player,
    } as Crease | null,
    extras: { wide: 0, noBall: 0, bye: 0, legBye: 0 },
    batting: [newBatter(striker!), newBatter(nonStriker!)],
    bowling,
    overTotals: [] as { bowler: string; runs: number; conceded: number }[],
    fallOfWickets: [] as Fall[],
  }
}

// Both the writer and the live scorecard use the same attribution rules.
// The browser receives already scored facts, never a simulated outcome.
export function updateFigures(before: Innings, ball: Figures, roster: Roster) {
  const { crease } = before
  if (!crease) throw new Error('Innings complete')
  const runs = before.runs + ball.totalRuns
  const wickets = before.wickets + Number(ball.isWicket)
  const legalBalls = before.legalBalls + Number(ball.isLegal)
  const deliveries = before.deliveries + 1
  const over = Math.floor(before.legalBalls / 6) + 1
  const overEnded = ball.isLegal && legalBalls % 6 === 0
  const inningsEnded =
    wickets === 10 ||
    legalBalls === ballsPerInnings ||
    (before.target !== null && runs >= before.target)
  const extras = { ...before.extras }
  if (ball.extrasType) extras[ball.extrasType] += ball.extrasRuns

  const overTotals = before.overTotals.slice()
  const previous = overTotals[over - 1]
  const conceded = (previous?.conceded ?? 0) + ball.bowlerRuns
  overTotals[over - 1] = {
    bowler: crease.bowler,
    runs: (previous?.runs ?? 0) + ball.totalRuns,
    conceded,
  }

  const bowling = before.bowling.map((b) =>
    b.player !== crease.bowler
      ? b
      : {
          ...b,
          legalBalls: b.legalBalls + Number(ball.isLegal),
          runs: b.runs + ball.bowlerRuns,
          wickets: b.wickets + Number(ball.bowlerWicket),
          wides: b.wides + Number(ball.extrasType === 'wide'),
          noBalls: b.noBalls + Number(ball.extrasType === 'noBall'),
          maidens: b.maidens + Number(overEnded && conceded === 0),
        },
  )
  const batting = before.batting.map((b) =>
    b.player !== crease.striker
      ? b
      : {
          ...b,
          runs: b.runs + ball.runsBat,
          ballsFaced: b.ballsFaced + Number(ball.extrasType !== 'wide'),
          fours: b.fours + Number(ball.runsBat === 4 && ball.boundaryAllowance === 4),
          sixes: b.sixes + Number(ball.runsBat === 6),
        },
  )

  const next = { ...crease }
  const fallOfWickets = before.fallOfWickets.slice()
  const dismissedPlayer = ball.dismissedEnd ? crease[ball.dismissedEnd] : null
  if (ball.dismissedEnd && ball.wicketType) {
    fallOfWickets.push({
      player: crease[ball.dismissedEnd],
      wicketType: ball.wicketType,
      bowler: ball.bowlerWicket ? crease.bowler : null,
      delivery: deliveries,
      runs,
      legalBalls,
    })
    if (!inningsEnded) {
      const incoming = roster[before.battingTeam][batting.length]!
      batting.push(newBatter(incoming))
      next[ball.dismissedEnd] = incoming
    }
  }
  // Complete the running (or replace a dismissed player) before changing ends for the over.
  if (ball.completedRuns % 2) [next.striker, next.nonStriker] = [next.nonStriker, next.striker]
  if (overEnded && !inningsEnded) {
    ;[next.striker, next.nonStriker] = [next.nonStriker, next.striker]
    next.bowler = bowling[over % bowling.length]!.player
  }
  const card: Innings = {
    ...before,
    runs,
    wickets,
    legalBalls,
    deliveries,
    extras,
    overTotals,
    batting,
    bowling,
    fallOfWickets,
    overStarted: !overEnded,
    freeHit: !inningsEnded && (ball.extrasType === 'noBall' || (before.freeHit && !ball.isLegal)),
    crease: inningsEnded ? null : next,
  }
  return { card, over, dismissedPlayer, overEnded, inningsEnded }
}

export function score(card: Innings) {
  const { innings, runs, wickets, target, legalBalls } = card
  const ballsRemaining = ballsPerInnings - legalBalls
  const runsNeeded = target === null ? null : Math.max(0, target - runs)
  return {
    innings,
    runs,
    wickets,
    target,
    legalBalls,
    overs: overs(legalBalls),
    runRate: rate(runs, legalBalls),
    ballsRemaining,
    runsNeeded,
    requiredRunRate: runsNeeded === null || !card.crease ? null : rate(runsNeeded, ballsRemaining),
  }
}

export function scorecard(card: Innings) {
  const lastFall = card.fallOfWickets.at(-1)
  return {
    ...card,
    ...score(card),
    completedOvers: Math.floor(card.legalBalls / 6),
    currentOver: card.crease ? Math.floor(card.legalBalls / 6) + 1 : null,
    partnership: card.crease && {
      runs: card.runs - (lastFall?.runs ?? 0),
      legalBalls: card.legalBalls - (lastFall?.legalBalls ?? 0),
    },
    batting: card.batting.map((b) => {
      const dismissal = card.fallOfWickets.find((w) => w.player === b.player) ?? null
      return {
        ...b,
        dismissal,
        status: dismissal ? 'out' : card.crease ? 'batting' : 'notOut',
        strikeRate: rate(b.runs, b.ballsFaced, 100),
      } as const
    }),
    bowling: card.bowling.map((b) => ({
      ...b,
      overs: overs(b.legalBalls),
      economy: rate(b.runs, b.legalBalls),
    })),
  }
}
