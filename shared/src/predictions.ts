export const buckets = ['0-5', '6-10', '11+'] as const
export type Bucket = (typeof buckets)[number]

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
