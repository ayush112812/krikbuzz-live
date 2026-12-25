import { updateFigures, score, type Innings, type Roster } from '@krikbuzz/shared'
import { scoreOutcome, type Outcome } from './delivery.js'

export {
  ballsPerInnings,
  overs,
  score,
  scorecard,
  startInnings,
  type Innings,
} from '@krikbuzz/shared'

export function recordDelivery(before: Innings, outcome: Outcome, roster: Roster) {
  const { crease } = before
  if (!crease) throw new Error('Innings complete')
  const needed = before.target === null ? null : before.target - before.runs
  const ball = scoreOutcome(outcome, before.freeHit, needed)
  const { card, over, dismissedPlayer, overEnded, inningsEnded } = updateFigures(
    before,
    ball,
    roster,
  )
  const delivery = {
    innings: before.innings,
    over,
    delivery: card.deliveries,
    batter: crease.striker,
    nonStriker: crease.nonStriker,
    bowler: crease.bowler,
    ...ball,
    dismissedPlayer,
    score: score(card),
  }
  return { card, delivery, overEnded, inningsEnded }
}
