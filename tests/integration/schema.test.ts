import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { seedDemo } from '../../server/src/demo.js'
import { matches, games, balls, users, predictions } from '../../server/src/schema.js'
import { testPool } from '../fixture.js'

let pool: Awaited<ReturnType<typeof testPool>>
beforeAll(async () => {
  pool = await testPool()
})
afterAll(async () => {
  await pool?.end()
})

it('serializes simultaneous seeds and keeps the same state on reconnect', async () => {
  const db = drizzle(pool)
  const outcomes = await Promise.all([seedDemo(db), seedDemo(db)])
  expect(outcomes.filter(Boolean).length).toBeLessThanOrEqual(1)
  const initial = await db.select().from(matches).where(eq(matches.id, 'demo'))
  expect(initial).toHaveLength(1)
  const other = await testPool()
  try {
    expect(await seedDemo(drizzle(other))).toBe(false)
    expect(await drizzle(other).select().from(matches).where(eq(matches.id, 'demo'))).toEqual(
      initial,
    )
  } finally {
    await other.end()
  }
})

it('keeps both games, a wide, a scorecard and users across reseeding and rolls back the fixture', async () => {
  const db = drizzle(pool)
  await seedDemo(db)
  const before = await db.select().from(matches).where(eq(matches.id, 'demo'))
  const rollback = new Error('end fixture')
  await expect(
    db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({ email: randomUUID() + '@example.com', name: 'Test', passwordHash: 'fixture' })
        .returning()
      await tx.insert(games).values({ matchId: 'demo', gameId: 2, startSeq: 2, roster: {} })
      const ball = {
        matchId: 'demo',
        gameId: 1,
        innings: 1,
        over: 1,
        seq: 1,
        legalBalls: 0,
        isLegal: false,
        batter: 'A',
        nonStriker: 'B',
        bowler: 'C',
        extrasType: 'wide',
        extrasRuns: 1,
        completedRuns: 0,
        totalRuns: 1,
        eventLabel: 'Wd',
        scoreAfter: { runs: 1 },
      }
      await tx.insert(balls).values([ball, { ...ball, gameId: 2, seq: 2 }])
      await tx
        .update(matches)
        .set({ currentGameId: 2, latestSeq: 2, scorecard: { runs: 1 }, overStarted: true })
        .where(eq(matches.id, 'demo'))
      await tx.execute(sql`set constraints all immediate`)
      expect(await seedDemo(tx)).toBe(false)
      expect(await tx.select().from(matches).where(eq(matches.id, 'demo'))).toMatchObject([
        { currentGameId: 2, latestSeq: 2, scorecard: { runs: 1 }, overStarted: true },
      ])
      expect(
        await tx.select().from(balls).where(eq(balls.matchId, 'demo')).orderBy(balls.seq),
      ).toMatchObject([
        { seq: 1, gameId: 1, completedRuns: 0, totalRuns: 1 },
        { seq: 2, gameId: 2 },
      ])
      expect(await tx.select().from(users).where(eq(users.id, user!.id))).toEqual([user])
      await expect(
        tx.transaction(async (sp) => {
          await sp.insert(balls).values({ ...ball, gameId: 2 })
        }),
      ).rejects.toMatchObject({ cause: { code: '23505' } })
      throw rollback
    }),
  ).rejects.toBe(rollback)
  expect(await db.select().from(matches).where(eq(matches.id, 'demo'))).toEqual(before)
})

it('rejects invalid roles, email casing, missing games, invalid buckets and duplicate picks', async () => {
  const db = drizzle(pool)
  await seedDemo(db)
  const email = randomUUID() + '@example.com'
  const input = { email, name: 'Test', passwordHash: 'fixture' }
  await expect(
    pool.query(
      "insert into users(email,name,password_hash,role) values ($1,'Test','fixture','owner')",
      [email],
    ),
  ).rejects.toMatchObject({ code: '23514' })
  await expect(
    db.insert(users).values({ ...input, email: email.toUpperCase() }),
  ).rejects.toMatchObject({ cause: { code: '23514' } })
  const [user] = await db.insert(users).values(input).returning()
  try {
    expect(user!.role).toBe('fan')
    const pick = {
      userId: user!.id,
      matchId: 'demo',
      gameId: 1,
      innings: 1,
      over: 1,
      bucket: '0-5' as const,
    }
    await expect(db.insert(predictions).values({ ...pick, gameId: 999 })).rejects.toMatchObject({
      cause: { code: '23503' },
    })
    await expect(db.insert(predictions).values({ ...pick, over: 21 })).rejects.toMatchObject({
      cause: { code: '23514' },
    })
    await expect(
      db.insert(predictions).values({ ...pick, bucket: sql`'other'` }),
    ).rejects.toMatchObject({ cause: { code: '23514' } })
    await db.insert(predictions).values(pick)
    await expect(db.insert(predictions).values({ ...pick, bucket: '11+' })).rejects.toMatchObject({
      cause: { code: '23505' },
    })
  } finally {
    await db.delete(predictions).where(eq(predictions.userId, user!.id))
    await db.delete(users).where(eq(users.id, user!.id))
  }
})
