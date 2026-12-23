import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { games, matches } from './schema.js'
import { demoRoster, bowlingOrder } from './cricket/roster.js'

export async function seedDemo(db: NodePgDatabase) {
  return db.transaction(async (tx) => {
    const created = await tx
      .insert(matches)
      .values({
        id: 'demo',
        title: 'Coast vs Hills',
        battingTeam: 'Coast',
        bowlingTeam: 'Hills',
        striker: demoRoster.Coast[0],
        nonStriker: demoRoster.Coast[1],
        bowler: bowlingOrder(demoRoster.Hills)[0]!,
        scorecard: {
          innings: [
            {
              battingTeam: 'Coast',
              runs: 0,
              wickets: 0,
              legalBalls: 0,
              batting: [],
              bowling: [],
              extras: 0,
            },
          ],
        },
      })
      .onConflictDoNothing({ target: matches.id })
      .returning({ id: matches.id })
    // Only the transaction that won the match insert can initialize its first game.
    if (!created.length) return false
    await tx.insert(games).values({ matchId: 'demo', gameId: 1, roster: demoRoster, startSeq: 1 })
    return true
  })
}
