import type { Outcome } from './delivery.js'
import { ballsPerInnings, type Innings } from './scorecard.js'

export type GeneratorState = { word: number; consecutiveIllegal: number }

export function seedGenerator(seed: number): GeneratorState {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError('Invalid seed')
  return { word: seed, consecutiveIllegal: 0 }
}

const increment = 0x6d2b79f5

// Each generated delivery consumes two draws. Verify a saved word without replaying the game.
export function matchesDrawCount(word: number, seed: number, deliveries: number) {
  return word === (seed + Math.imul(deliveries * 2, increment)) >>> 0
}

// Mulberry32, with the entire unsigned 32-bit state passed explicitly.
function draw(word: number) {
  const next = (word + increment) >>> 0
  let value = Math.imul(next ^ (next >>> 15), next | 1)
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
  return { word: next, fraction: ((value ^ (value >>> 14)) >>> 0) / 2 ** 32 }
}

function choose(card: Innings, allowIllegal: boolean, roll: number, detail: number): Outcome {
  if (allowIllegal && roll < 0.03) return { kind: 'wide', completedRuns: detail < 0.12 ? 1 : 0 }
  if (allowIllegal && roll < 0.04) {
    if (detail < 0.15) return { kind: 'noBall', boundary: 4 }
    return { kind: 'noBall', completedRuns: detail < 0.55 ? 1 : 0 }
  }
  if (roll < 0.04) return { kind: 'bat', completedRuns: 0 }
  if (roll < 0.055) return { kind: detail < 0.3 ? 'bye' : 'legBye', completedRuns: 1 }
  if (roll < 0.06) return { kind: 'runOut', end: detail < 0.5 ? 'striker' : 'nonStriker' }

  // Attack in the powerplay, at the death and when chasing more than ten an over.
  const late = card.legalBalls >= 90
  const pressure =
    card.target !== null && (card.target - card.runs) * 6 > (ballsPerInnings - card.legalBalls) * 10
  const attack = (late ? 0.06 : card.legalBalls < 36 ? 0.03 : 0) + (pressure ? 0.03 : 0)
  const wicketChance = card.freeHit ? 0 : 0.035 + attack / 3
  const boundaryChance = 0.14 + attack + (card.freeHit ? 0.14 : 0) - (card.wickets >= 7 ? 0.05 : 0)
  if (roll < 0.06 + wicketChance) {
    return { kind: 'wicket', dismissal: detail < 0.6 ? 'caught' : detail < 0.85 ? 'bowled' : 'lbw' }
  }
  if (roll < 0.06 + wicketChance + boundaryChance)
    return { kind: 'bat', boundary: detail < (late ? 0.4 : 0.28) ? 6 : 4 }

  if (roll < 0.56) return { kind: 'bat', completedRuns: 0 }
  if (roll < 0.9) return { kind: 'bat', completedRuns: 1 }
  return { kind: 'bat', completedRuns: roll < 0.992 ? 2 : 3 }
}

export function generateDelivery(card: Innings, state: GeneratorState) {
  if (!card.crease) throw new Error('Innings complete')
  const { word, consecutiveIllegal } = state
  if (
    !Number.isInteger(word) ||
    word < 0 ||
    word > 0xffffffff ||
    !Number.isInteger(consecutiveIllegal) ||
    consecutiveIllegal < 0 ||
    consecutiveIllegal > 2
  )
    throw new RangeError('Invalid generator state')
  const roll = draw(word)
  const detail = draw(roll.word)
  const outcome = choose(card, consecutiveIllegal < 2, roll.fraction, detail.fraction)
  const illegal = outcome.kind === 'wide' || outcome.kind === 'noBall'
  return {
    outcome,
    state: { word: detail.word, consecutiveIllegal: illegal ? consecutiveIllegal + 1 : 0 },
  }
}
