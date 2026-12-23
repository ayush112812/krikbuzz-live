import { predictionWindow } from '@krikbuzz/shared'
import type { Game } from './cricket/game.js'
import { score, scorecard } from './cricket/scorecard.js'

// Always describes the active innings, even when the delivery just closed another one.
export function activeScore({ gameId, current, firstInnings }: Game, status: string) {
  const card = scorecard(current)
  if (!current.crease || card.currentOver === null) throw new Error('No active innings')
  const window = predictionWindow({
    status,
    gameId,
    innings: current.innings,
    legalBalls: current.legalBalls,
    overStarted: current.overStarted,
    inningsEnded: false,
  })
  return {
    gameId,
    ...score(current),
    ...current.crease,
    battingTeam: current.battingTeam,
    bowlingTeam: current.bowlingTeam,
    currentOver: card.currentOver,
    overStarted: current.overStarted,
    freeHit: current.freeHit,
    predictionWindow: window,
    nextOverToPredict: window?.over ?? null,
    scorecard: { innings: firstInnings ? [scorecard(firstInnings), card] : [card] },
  }
}
