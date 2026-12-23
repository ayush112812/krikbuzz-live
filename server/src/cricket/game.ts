import type { Outcome } from './delivery.js'
import { demoRoster, type Roster, type Team } from './roster.js'
import { recordDelivery, startInnings, type Innings } from './scorecard.js'

type Result = { by: 'runs' | 'wickets'; winner: Team; margin: number } | { by: 'tie' }

export type Game = {
  gameId: number
  roster: Roster
  firstInnings: Innings | null
  current: Innings
  result: Result | null
}

export function startGame(gameId = 1, roster: Roster = demoRoster): Game {
  if (!Number.isSafeInteger(gameId) || gameId < 1) throw new Error('Invalid game number')
  const players = [...roster.Coast, ...roster.Hills]
  if (
    roster.Coast.length !== 11 ||
    roster.Hills.length !== 11 ||
    players.some((p) => !p.trim() || p !== p.trim()) ||
    new Set(players).size !== 22
  )
    throw new Error('Expected two distinct playing XIs')
  return { gameId, roster, firstInnings: null, current: startInnings(roster, null), result: null }
}

export function nextGame(game: Game) {
  if (!game.result) throw new Error('Game still in progress')
  return startGame(game.gameId + 1, game.roster)
}

function result(first: Innings, second: Innings): Result {
  if (second.runs > first.runs)
    return { by: 'wickets', winner: second.battingTeam, margin: 10 - second.wickets }
  if (second.runs < first.runs)
    return { by: 'runs', winner: first.battingTeam, margin: first.runs - second.runs }
  return { by: 'tie' }
}

export function playDelivery(game: Game, innings: 1 | 2, outcome: Outcome) {
  const { current, roster, gameId } = game
  if (game.result) throw new Error('Game complete')
  if (innings !== current.innings) throw new Error('Inactive innings')

  // Capture the delivering innings even when the returned game is ready for the chase.
  const { card, delivery, overEnded, inningsEnded } = recordDelivery(current, outcome, roster)
  let state: Game = { ...game, current: card }
  if (inningsEnded) {
    if (game.firstInnings) state.result = result(game.firstInnings, card)
    else state = { ...state, firstInnings: card, current: startInnings(roster, card.runs + 1) }
  }
  return { state, delivery: { gameId, ...delivery }, overEnded, inningsEnded }
}

export type Ball = ReturnType<typeof playDelivery>['delivery']
