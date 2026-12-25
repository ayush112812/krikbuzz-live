import { z } from 'zod'

const team = z.enum(['Coast', 'Hills'])
const innings = z.literal([1, 2])
const count = z.int().nonnegative()
const player = z.string().min(1).max(80)
const wicketType = z.enum(['caught', 'bowled', 'lbw', 'runOut'])
const legalBalls = count.max(120)
const wickets = count.max(10)
// At most two illegal attempts precede each legal ball in the generator.
const attempts = count.max(360)
const runs = count.max(360 * 7)
const batter = z.strictObject({
  player,
  runs,
  ballsFaced: attempts,
  fours: attempts,
  sixes: attempts,
})
const bowler = z.strictObject({
  player,
  legalBalls: count.max(24),
  runs,
  wickets,
  wides: count.max(48),
  noBalls: count.max(48),
  maidens: count.max(4),
})
const fall = z.strictObject({
  player,
  wicketType,
  bowler: player.nullable(),
  delivery: attempts.positive(),
  runs,
  legalBalls,
})

export const inningsState = z.strictObject({
  innings,
  battingTeam: team,
  bowlingTeam: team,
  target: count
    .positive()
    .max(360 * 7 + 1)
    .nullable(),
  runs,
  wickets,
  legalBalls,
  deliveries: attempts,
  overStarted: z.boolean(),
  freeHit: z.boolean(),
  crease: z.strictObject({ striker: player, nonStriker: player, bowler: player }).nullable(),
  extras: z.strictObject({ wide: runs, noBall: runs, bye: runs, legBye: runs }),
  batting: z.array(batter).min(2).max(11),
  bowling: z.array(bowler).length(5),
  overTotals: z.array(z.strictObject({ bowler: player, runs, conceded: runs })).max(20),
  fallOfWickets: z.array(fall).max(10),
})

const over = count.min(1).max(20)
const overs = z.string().regex(/^\d+\.[0-5]$/)
const rate = z.number().nonnegative()
const gameId = count.positive()
const timestamp = z.iso.datetime()

export const publicScore = z.strictObject({
  innings,
  runs,
  wickets,
  target: inningsState.shape.target,
  legalBalls,
  overs,
  runRate: rate,
  ballsRemaining: legalBalls,
  runsNeeded: count.nullable(),
  requiredRunRate: rate.nullable(),
})

const inningsCard = inningsState.extend({
  ...publicScore.shape,
  completedOvers: count.max(20),
  currentOver: over.nullable(),
  partnership: z.strictObject({ runs, legalBalls }).nullable(),
  batting: z
    .array(
      batter.extend({
        dismissal: fall.nullable(),
        status: z.enum(['batting', 'notOut', 'out']),
        strikeRate: rate,
      }),
    )
    .max(11),
  bowling: z.array(bowler.extend({ overs, economy: rate })).length(5),
})

const activeScore = publicScore.extend({
  gameId,
  battingTeam: team,
  bowlingTeam: team,
  striker: player,
  nonStriker: player,
  bowler: player,
  currentOver: over,
  overStarted: z.boolean(),
  freeHit: z.boolean(),
  nextOverToPredict: over.nullable(),
  predictionWindow: z.strictObject({ gameId, innings, over }).nullable(),
})

export const liveScore = activeScore.extend({
  batters: z.array(inningsCard.shape.batting.element).length(2),
  bowling: inningsCard.shape.bowling.element,
})
export type LiveScore = z.infer<typeof liveScore>

export const socketReady = z.strictObject({
  type: z.literal('ready'),
  matchId: z.string(),
  through: count,
})

const reference = { type: z.literal('commentary'), matchId: z.string(), seq: count.positive() }
export const commentaryEvent = z.discriminatedUnion('commentaryStatus', [
  z.strictObject({
    ...reference,
    commentaryStatus: z.literal('ready'),
    commentary: z.string().min(1).max(112),
  }),
  z.strictObject({ ...reference, commentaryStatus: z.literal('failed'), commentary: z.null() }),
])
export const commentaryHistory = z.array(commentaryEvent).max(25)
export type CommentaryEvent = z.infer<typeof commentaryEvent>

export const deliveryDetails = z.object({
  delivery: attempts.positive(),
  freeHit: z.boolean(),
  dismissedEnd: z.enum(['striker', 'nonStriker']).nullable(),
  bowlerRuns: count,
  bowlerWicket: z.boolean(),
  boundaryAllowance: z.literal([0, 4, 6]),
  overEnded: z.boolean(),
  inningsEnded: z.boolean(),
  gameEnded: z.boolean(),
  result: z.string().nullable(),
  // Older rows predate the live score projection and still replay their immutable facts.
  after: liveScore.optional(),
})

export const publicBall = z.strictObject({
  ...deliveryDetails.shape,
  type: z.literal('ball'),
  matchId: z.string(),
  seq: count.positive(),
  gameId,
  innings,
  over,
  overs,
  isLegal: z.boolean(),
  batter: player,
  nonStriker: player,
  bowler: player,
  runsBat: count,
  extrasType: z.enum(['wide', 'noBall', 'bye', 'legBye']).nullable(),
  extrasRuns: count,
  totalRuns: count,
  completedRuns: count,
  boundaryType: z.enum(['four', 'six']).nullable(),
  isWicket: z.boolean(),
  wicketType: wicketType.nullable(),
  dismissedPlayer: player.nullable(),
  eventLabel: z.string(),
  score: publicScore,
  createdAt: timestamp,
  commentary: z.string().nullable(),
  commentaryStatus: z.enum(['pending', 'processing', 'ready', 'failed']),
})

export const matchSnapshot = activeScore.extend({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  latestSeq: count,
  lastBallAt: timestamp.nullable(),
  scorecard: z.strictObject({ innings: z.array(inningsCard).min(1).max(2) }),
  recentBalls: z.array(publicBall).max(24),
  previousResult: z.strictObject({ gameId, result: z.string() }).nullable(),
})

export const matchesResponse = z.strictObject({ matches: z.array(matchSnapshot) })
export const ballsResponse = z.strictObject({ balls: z.array(publicBall) })
export const simulationResponse = z.strictObject({ seq: count.positive() })
export type PublicBall = z.infer<typeof publicBall>
export type MatchSnapshot = z.infer<typeof matchSnapshot>

// Share one projection between the initial snapshot and the writer. Keep only
// the two batters at the crease and current bowler on each historical row.
const scoreProjection = liveScore.strip()
export function liveScoreFromSnapshot(
  snapshot: z.infer<typeof activeScore> & Pick<MatchSnapshot, 'scorecard'>,
): LiveScore {
  const current = snapshot.scorecard.innings.at(-1)
  if (!current) throw new Error('Missing active innings')
  const { striker, nonStriker, bowler } = snapshot
  return scoreProjection.parse({
    ...snapshot,
    batters: [striker, nonStriker].map((name) => current.batting.find((b) => b.player === name)),
    bowling: current.bowling.find((b) => b.player === bowler),
  })
}
