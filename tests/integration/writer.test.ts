import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { CheckpointError, restoreMatch } from '../../server/src/checkpoint.js'
import { playDelivery, startGame } from '../../server/src/cricket/game.js'
import { generateDelivery, seedGenerator } from '../../server/src/cricket/generator.js'
import { seedDemo } from '../../server/src/demo.js'
import { balls, games, inningsSummaries, matches } from '../../server/src/schema.js'
import { simulatorStatus } from '../../server/src/simulate.js'
import { advanceMatch, intervalMs } from '../../server/src/writer.js'
import { isolatedMatch } from '../match-fixture.js'

let fixture: Awaited<ReturnType<typeof isolatedMatch>>
let due: number

beforeEach(async () => {
  fixture = await isolatedMatch()
  due = Date.now() + 60000
})

afterEach(async () => {
  await fixture?.close()
})

async function readState() {
  const [match] = await fixture.db.select().from(matches)
  const [game] = await fixture.db.select().from(games).where(eq(games.gameId, match!.currentGameId))
  return { match: match!, game: game! }
}

it('detects a missing beat independently of the HTTP listener', async () => {
  const { db, pool } = fixture
  expect(await simulatorStatus(db)).toMatchObject({ simulator: 'stalled', latestSeq: 0 })
  await advanceMatch(db, 'demo', 'auto')
  expect(await simulatorStatus(db)).toMatchObject({ simulator: 'current', latestSeq: 1 })
  await pool.query("UPDATE matches SET last_ball_at=clock_timestamp()-interval '4 seconds'")
  expect(await simulatorStatus(db)).toMatchObject({ simulator: 'stalled', latestSeq: 1 })
})

it('rolls back the counter, scoring, generator and schedule if the ball insert fails', async () => {
  const { db, pool } = fixture
  const before = await readState()
  await pool.query('ALTER TABLE balls ADD CONSTRAINT reject_insert CHECK (seq <> 1)')
  await expect(advanceMatch(db, 'demo', 'auto')).rejects.toMatchObject({
    cause: { code: '23514', constraint: 'reject_insert' },
  })
  expect(await readState()).toEqual(before)
  expect(await db.select().from(balls)).toEqual([])
  await pool.query('ALTER TABLE balls DROP CONSTRAINT reject_insert')
  expect(await advanceMatch(db, 'demo', 'auto')).toMatchObject({ kind: 'committed', seq: 1 })
  expect(await db.select().from(balls)).toMatchObject([
    {
      seq: 1,
      publishedAt: null,
      commentary: null,
      commentaryStatus: 'pending',
      commentaryAttempts: 0,
      commentaryClaimId: null,
      commentaryClaimedAt: null,
    },
  ])
})

it('hides the ball and its counter from other connections until the outer transaction commits', async () => {
  const { db } = fixture
  await db.transaction(async (tx) => {
    await advanceMatch(tx, 'demo', 'auto')
    expect(await tx.select().from(balls)).toHaveLength(1)
    expect((await readState()).match.latestSeq).toBe(0)
    expect(await db.select().from(balls)).toHaveLength(0)
  })
  expect((await readState()).match.latestSeq).toBe(1)
  expect(await db.select().from(balls)).toHaveLength(1)
})

it('serializes workers on one due tick and resets the schedule after downtime or manual play', async () => {
  const { db } = fixture
  const tick = (offset: number) => advanceMatch(db, 'demo', 'auto', new Date(due + offset))
  const race = await Promise.all([tick(0), tick(0), tick(0)])
  expect(race.map((r) => r.kind).sort()).toEqual(['committed', 'waiting', 'waiting'])
  expect(await tick(2499)).toEqual({ kind: 'waiting', waitMs: 1 })
  expect(await tick(2540)).toMatchObject({ kind: 'committed', seq: 2, delayMs: 40, waitMs: 2460 })
  expect(await tick(60000)).toMatchObject({ kind: 'committed', seq: 3, waitMs: 2500 })
  expect(await tick(60000)).toEqual({ kind: 'waiting', waitMs: 2500 })
  expect(await advanceMatch(db, 'demo', 'manual', new Date(due + 60999))).toEqual({
    kind: 'throttled',
  })
  expect(await advanceMatch(db, 'demo', 'manual', new Date(due + 61000))).toMatchObject({
    kind: 'committed',
    seq: 4,
  })
  expect(await tick(62500)).toEqual({ kind: 'waiting', waitMs: 1000 })
  expect(await tick(63500)).toMatchObject({ kind: 'committed', seq: 5 })
  await db.update(matches).set({ status: 'paused' })
  expect(await tick(66000)).toEqual({ kind: 'inactive' })
  expect(await advanceMatch(db, 'demo', 'manual')).toEqual({ kind: 'inactive' })
  expect((await readState()).match.latestSeq).toBe(5)
})

it('reopens from a committed free hit, reseeds without rewinding and rolls back a failed innings boundary', async () => {
  const { db, pool, connect } = fixture
  let game = startGame()
  let generator = seedGenerator(1)
  let seq = 0
  let restarted = false
  while (!game.firstInnings) {
    const generated = generateDelivery(game.current, generator)
    const step = playDelivery(game, 1, generated.outcome)
    const at = new Date(due + seq * intervalMs)
    if (step.inningsEnded) {
      const before = await readState()
      await pool.query(
        'ALTER TABLE innings_summaries ADD CONSTRAINT reject_summary CHECK (innings <> 1)',
      )
      await expect(advanceMatch(db, 'demo', 'auto', at)).rejects.toMatchObject({
        cause: { constraint: 'reject_summary' },
      })
      expect(await readState()).toEqual(before)
      expect(await db.select().from(inningsSummaries)).toHaveLength(0)
      expect(await db.select().from(balls)).toHaveLength(seq)
      await pool.query('ALTER TABLE innings_summaries DROP CONSTRAINT reject_summary')
    }
    if (game.current.freeHit && !restarted) {
      const other = connect()
      try {
        const reopened = drizzle(other)
        const before = await readState()
        expect(await seedDemo(reopened)).toBe(false)
        expect(await readState()).toEqual(before)
        expect(restoreMatch(before.match, before.game)).toEqual({ game, seed: 1, generator })
        expect(await advanceMatch(reopened, 'demo', 'auto', at)).toMatchObject({
          kind: 'committed',
          seq: seq + 1,
        })
        restarted = true
      } finally {
        await other.end()
      }
    } else {
      expect(await advanceMatch(db, 'demo', 'auto', at)).toMatchObject({
        kind: 'committed',
        seq: seq + 1,
      })
    }
    seq++
    game = step.state
    generator = generated.state
    const stored = await readState()
    expect(restoreMatch(stored.match, stored.game)).toEqual({ game, seed: 1, generator })
  }
  expect(restarted).toBe(true)
  expect(await db.select().from(inningsSummaries)).toMatchObject([
    { gameId: 1, innings: 1, finalSeq: seq, status: 'pending' },
  ])
  expect(await db.select().from(balls)).toHaveLength(seq)
}, 30000)

it('recognizes only the exact original unplayed seed and upgrades it on the first commit', async () => {
  const { db } = fixture
  const original = {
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
  }
  await db.update(matches).set({ scorecard: original })
  const before = await readState()
  expect(restoreMatch(before.match, before.game).game).toEqual(startGame())
  expect(await advanceMatch(db, 'demo', 'auto', new Date(due))).toMatchObject({
    kind: 'committed',
    seq: 1,
  })
  expect((await readState()).match.scorecard).toMatchObject({ version: 1, gameId: 1 })
  await db.update(matches).set({ scorecard: original })
  await expect(advanceMatch(db, 'demo', 'auto', new Date(due + intervalMs))).rejects.toBeInstanceOf(
    CheckpointError,
  )
})

it('stops on corrupt counters, state, identities or generator position without consuming a sequence', async () => {
  const { db, pool } = fixture
  const before = await readState()
  for (const [path, value] of [
    ['{version}', '2'],
    ['{generator,word}', '42'],
    ['{current,batting,0,runs}', '3'],
    ['{current,legalBalls}', '121'],
    ['{current,crease,striker}', '"unknown"'],
    ['{current,freeHit}', 'true'],
  ]) {
    await pool.query('UPDATE matches SET scorecard=jsonb_set(scorecard,$1,$2)', [path, value])
    await expect(advanceMatch(db, 'demo', 'auto')).rejects.toBeInstanceOf(CheckpointError)
    expect((await readState()).match.latestSeq).toBe(0)
    await db.update(matches).set({ scorecard: before.match.scorecard })
  }
  expect(await db.select().from(balls)).toEqual([])
})
