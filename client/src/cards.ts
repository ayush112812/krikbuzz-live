import {
  demoRoster,
  scorecard,
  startInnings,
  updateFigures,
  type MatchSnapshot,
  type PublicBall,
} from '@krikbuzz/shared'

export type Cards = MatchSnapshot['scorecard']['innings']
export type Card = Cards[number]

// Advance only from the same consecutive delivery accepted by the score.
// Keep the closing figures under the delivering innings, even on a chase reset.
export function advanceCards(cards: Cards, ball: PublicBall): Cards {
  const current = cards.at(-1)!
  if (ball.gameEnded) return [scorecard(startInnings(demoRoster, null))]
  const { card } = updateFigures(current, ball, demoRoster)
  const next = scorecard(card)
  return ball.inningsEnded
    ? [next, scorecard(startInnings(demoRoster, ball.score.runs + 1))]
    : [...cards.slice(0, -1), next]
}
