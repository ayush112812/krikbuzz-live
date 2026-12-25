import { eq, sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { readStorageConfig } from './config.js'
import { matches } from './schema.js'
import { runSimulator } from './simulator.js'
import { openPool } from './storage.js'
import { advanceMatch } from './writer.js'
import { markProgress } from './progress.js'

// A healthy HTTP listener says nothing about the separate simulator process.
export async function simulatorStatus(db: NodePgDatabase) {
  const [row] = await db
    .select({
      latestSeq: matches.latestSeq,
      lastBallAt: matches.lastBallAt,
      live: sql<boolean>`status = 'live' and last_ball_at >= clock_timestamp() - interval '3 seconds'`,
    })
    .from(matches)
    .where(eq(matches.id, 'demo'))
  if (!row) return { simulator: 'missing' }
  return {
    simulator: row.live ? 'current' : 'stalled',
    latestSeq: row.latestSeq,
    lastBallAt: row.lastBallAt,
  }
}

async function start() {
  const pool = openPool(readStorageConfig(process.env), 1, true)
  const db = drizzle(pool)
  const stop = new AbortController()
  const shutdown = () => stop.abort()
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  try {
    if (process.argv[2] === '--status') {
      const status = await simulatorStatus(db)
      console.log(JSON.stringify(status))
      if (status.simulator !== 'current') process.exitCode = 1
      return
    }
    await runSimulator(
      async () => {
        const result = await advanceMatch(db, 'demo', 'auto')
        if (result.kind === 'committed' || result.kind === 'waiting') markProgress()
        return result
      },
      stop.signal,
      { standby: process.argv[2] === '--standby', trace: process.env.SIMULATOR_TRACE === 'yes' },
    )
  } finally {
    process.off('SIGINT', shutdown)
    process.off('SIGTERM', shutdown)
    await pool.end()
  }
}

if (import.meta.main) {
  start().catch(() => {
    console.error(JSON.stringify({ simulator: 'failed', reason: 'startup-or-shutdown' }))
    process.exitCode = 1
  })
}
