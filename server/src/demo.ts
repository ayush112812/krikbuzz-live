import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { games, matches } from './schema.js'

const coast = [
  'A. Rao',
  'P. Das',
  'I. Bose',
  'M. Shah',
  'R. Joshi',
  'V. Menon',
  'S. Nair',
  'K. Roy',
  'T. Reddy',
  'N. Sen',
  'J. Singh',
]
const hills = [
  'L. Jain',
  'S. Ali',
  'D. Patel',
  'Y. Kapoor',
  'Z. Malik',
  'H. Kumar',
  'G. Dev',
  'M. Gill',
  'S. Khan',
  'A. Paul',
  'R. Soni',
]

export async function seedDemo(db: NodePgDatabase) {
  return db.transaction(async (tx) => {
    const created = await tx
      .insert(matches)
      .values({
        id: 'demo',
        title: 'Coast vs Hills',
        battingTeam: 'Coast',
        bowlingTeam: 'Hills',
        striker: coast[0]!,
        nonStriker: coast[1]!,
        bowler: hills[8]!,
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
    await tx
      .insert(games)
      .values({ matchId: 'demo', gameId: 1, roster: { Coast: coast, Hills: hills }, startSeq: 1 })
    return true
  })
}
