import { z } from 'zod'

const dismissal = z.enum(['bowled', 'caught', 'lbw'])
const outcomeSchema = z.union([
  z.strictObject({
    kind: z.enum(['bat', 'wide', 'noBall']),
    completedRuns: z.int().min(0).max(4),
  }),
  z.strictObject({
    kind: z.enum(['bye', 'legBye']),
    completedRuns: z.int().min(1).max(4),
  }),
  z.strictObject({ kind: z.enum(['bat', 'noBall']), boundary: z.literal([4, 6]) }),
  z.strictObject({ kind: z.enum(['wide', 'bye', 'legBye']), boundary: z.literal(4) }),
  z.strictObject({ kind: z.literal('wicket'), dismissal }),
  // A failed return to the original end, before crossing. No run completed.
  z.strictObject({ kind: z.literal('runOut'), end: z.enum(['striker', 'nonStriker']) }),
])

export type Outcome = z.infer<typeof outcomeSchema>
export type Delivery = ReturnType<typeof scoreOutcome>
export type Wicket = NonNullable<Delivery['wicketType']>

export function scoreOutcome(input: Outcome, freeHit: boolean, needed: number | null) {
  const outcome = outcomeSchema.parse(input)
  const { kind } = outcome
  if (freeHit && kind === 'wicket') throw new Error('Invalid dismissal on a free hit')

  const isLegal = kind !== 'wide' && kind !== 'noBall'
  const penalty = isLegal ? 0 : 1
  // The match can finish on the penalty alone. Otherwise award a winning boundary in full.
  const remaining = needed === null ? Infinity : needed - penalty
  const boundaryAllowance = 'boundary' in outcome && remaining > 0 ? outcome.boundary : 0
  const completedRuns = 'completedRuns' in outcome ? Math.min(outcome.completedRuns, remaining) : 0
  const totalRuns = penalty + completedRuns + boundaryAllowance
  const runsBat = kind === 'bat' || kind === 'noBall' ? completedRuns + boundaryAllowance : 0
  const extrasType =
    kind === 'wide' || kind === 'noBall' || kind === 'bye' || kind === 'legBye' ? kind : null
  const wicketType = kind === 'wicket' ? outcome.dismissal : kind === 'runOut' ? 'runOut' : null
  const dismissedEnd = kind === 'runOut' ? outcome.end : kind === 'wicket' ? 'striker' : null
  const suffix = { wide: 'Wd', noBall: 'Nb', bye: 'B', legBye: 'Lb' }
  return {
    isLegal,
    freeHit,
    runsBat,
    extrasType,
    extrasRuns: totalRuns - runsBat,
    completedRuns,
    boundaryAllowance,
    boundaryType: boundaryAllowance === 6 ? 'six' : boundaryAllowance === 4 ? 'four' : null,
    totalRuns,
    bowlerRuns: kind === 'bye' || kind === 'legBye' ? 0 : totalRuns,
    isWicket: wicketType !== null,
    wicketType,
    dismissedEnd,
    bowlerWicket: kind === 'wicket',
    eventLabel: wicketType ? 'W' : String(totalRuns) + (extrasType ? suffix[extrasType] : ''),
  } as const
}
