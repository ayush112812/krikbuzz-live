import { playDelivery, startGame } from '../../server/src/cricket/game.js'
import type { Outcome } from '../../server/src/cricket/delivery.js'
import type { Fact, Snapshot } from '../../server/src/ask-stats.js'

export const dot = { kind: 'bat', completedRuns: 0 } as const
export const six = { kind: 'bat', boundary: 6 } as const
export const opening: Outcome[] = [
  { kind: 'wide', completedRuns: 1 },
  { kind: 'noBall', boundary: 4 },
  six,
  { kind: 'bat', completedRuns: 4 },
  { kind: 'bye', completedRuns: 1 },
  { kind: 'legBye', completedRuns: 1 },
  { kind: 'runOut', end: 'nonStriker' },
  { kind: 'wicket', dismissal: 'caught' },
  six,
]
export function fixtureGame(outcomes: Outcome[] = opening) {
  let game = startGame()
  const rows: Fact[] = []
  for (const outcome of outcomes) {
    const { state, delivery } = playDelivery(game, game.current.innings, outcome)
    rows.push({ ...delivery, seq: rows.length + 1, legalBalls: delivery.score.legalBalls })
    game = state
  }
  const snapshot: Snapshot = {
    matchId: 'demo',
    game,
    asOfSeq: rows.length,
    startSeq: 1,
    status: 'live',
  }
  return { snapshot, rows }
}
