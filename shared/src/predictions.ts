import { z } from 'zod'

export const buckets = ['0-5', '6-10', '11+'] as const
export type Bucket = (typeof buckets)[number]

const gameId = z.int().positive()
export const predictionRequest = z.strictObject({
  innings: z.literal([1, 2]),
  over: z.int().min(1).max(20),
  bucket: z.enum(buckets),
})
export type PredictionRequest = z.infer<typeof predictionRequest>
export const prediction = predictionRequest.extend({
  gameId,
  status: z.enum(['pending', 'scored', 'void']),
  actualRuns: z.int().nonnegative().nullable(),
  actualBucket: z.enum(buckets).nullable(),
  points: z.literal([0, 3, 10]).nullable(),
})
export type Prediction = z.infer<typeof prediction>

const standings = z.array(
  z.strictObject({
    rank: z.int().positive(),
    userId: z.uuid(),
    name: z.string().min(1).max(80),
    points: z.int().nonnegative(),
  }),
)
export const leaderboardResponse = z.strictObject({
  gameId,
  through: z.int().nonnegative(),
  leaderboard: standings,
  predictions: z.array(prediction).optional(),
})
export type Leaderboard = z.infer<typeof leaderboardResponse>
export const leaderboardEvent = leaderboardResponse.omit({ predictions: true }).extend({
  type: z.literal('leaderboard'),
  matchId: z.string(),
  leaderboard: standings.nullable(),
})
export type LeaderboardEvent = z.infer<typeof leaderboardEvent>

type PredictionState = {
  status: string
  gameId: number
  innings: 1 | 2
  legalBalls: number
  overStarted: boolean
  inningsEnded: boolean
}

export function predictionWindow(state: PredictionState) {
  const { status, gameId, innings, legalBalls, overStarted, inningsEnded } = state
  if (status !== 'live' || inningsEnded) return null
  // A wide or no-ball can lock an over with zero legal deliveries.
  const over = Math.floor(legalBalls / 6) + 1 + Number(overStarted)
  return over <= 20 ? { gameId, innings, over } : null
}

export function bucketForRuns(runs: number): Bucket {
  if (!Number.isSafeInteger(runs) || runs < 0) throw new RangeError('Invalid over total')
  return runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+'
}

export function predictionPoints(pick: Bucket, actual: Bucket) {
  const chosen = buckets.indexOf(pick)
  const result = buckets.indexOf(actual)
  if (chosen < 0 || result < 0) throw new Error('Unknown prediction bucket')
  const distance = Math.abs(chosen - result)
  return distance === 0 ? 10 : distance === 1 ? 3 : 0
}
