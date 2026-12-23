import { randomInt } from 'node:crypto'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { games, matches } from './schema.js'
import { matchColumns } from './checkpoint.js'
import { startGame } from './cricket/game.js'
import { seedGenerator } from './cricket/generator.js'
import { matchTransaction } from './transaction.js'

export async function seedDemo(db: NodePgDatabase, seed = randomInt(2 ** 32)) {
  const game = startGame()
  return matchTransaction(db, async (tx) => {
    const created = await tx
      .insert(matches)
      .values({
        id: 'demo',
        title: 'Coast vs Hills',
        ...matchColumns(game, seed, seedGenerator(seed)),
      })
      .onConflictDoNothing({ target: matches.id })
      .returning({ id: matches.id })
    // Only the transaction that won the match insert can initialize its first game.
    if (!created.length) return false
    await tx
      .insert(games)
      .values({ matchId: 'demo', gameId: game.gameId, roster: game.roster, startSeq: 1 })
    return true
  })
}
