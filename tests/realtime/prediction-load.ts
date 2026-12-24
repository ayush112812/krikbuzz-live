import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type pg from 'pg'
import { SignJWT } from 'jose'
import { buckets, prediction, type LiveScore } from '@krikbuzz/shared'
import { users } from '../../server/src/schema.js'
import { readLeaderboard } from '../../server/src/predictions.js'
import type { Cluster } from './cluster.js'
import { distribution } from './loopback.js'

// Observe round trips on isolated fixture connections only. Never record SQL or parameters.
export function observePool(pool: pg.Pool) {
  const seen = new WeakSet<pg.PoolClient>()
  const transactions: { queries: number; duration: number; lock: number; settlement: boolean }[] =
    []
  let waiting = 0
  let connections = 0
  let boards = 0
  pool.on('acquire', (client) => {
    connections = Math.max(connections, pool.totalCount)
    waiting = Math.max(waiting, pool.waitingCount)
    if (seen.has(client)) return
    seen.add(client)
    let started = 0
    let queries = 0
    let lock = 0
    let settlement = false
    let measured = false
    client.query = new Proxy(client.query, {
      apply(target, receiver, args) {
        const text = String(args[0].text ?? args[0])
          .trim()
          .toLowerCase()
        const at = performance.now()
        if (text.startsWith('begin')) {
          started = at
          queries = lock = 0
          measured = settlement = false
        }
        if (text.includes('as leaderboard')) boards++
        if (started) queries++
        if (text.startsWith('update "predictions"')) settlement = true
        if (text.startsWith('insert into "predictions"') || text.startsWith('insert into "balls"'))
          measured = true
        const result = Reflect.apply(target, receiver, args)
        if (text.endsWith('for update') && started)
          return result.then((value: unknown) => {
            lock = performance.now() - at
            return value
          })
        if (text === 'commit' && measured) {
          return result.then((value: unknown) => {
            transactions.push({ queries, duration: performance.now() - started, lock, settlement })
            started = 0
            return value
          })
        }
        return result
      },
    })
  })
  function summary(rows: typeof transactions) {
    return {
      count: rows.length,
      calls: distribution(rows.map((t) => t.queries)),
      transactionMs: distribution(rows.map((t) => t.duration)),
      lockReadMs: distribution(rows.map((t) => t.lock)),
    }
  }
  return () => ({
    connections,
    waiting,
    boards,
    ordinary: summary(transactions.filter((t) => !t.settlement)),
    settlement: summary(transactions.filter((t) => t.settlement)),
  })
}

export async function players(db: Cluster['db'], key: string, count: number) {
  const fans = await db
    .insert(users)
    .values(
      Array.from({ length: count }, (_, i) => ({
        name: 'Fan ' + (i + 1),
        email: randomUUID() + '@example.com',
        passwordHash: 'unused',
      })),
    )
    .returning({ id: users.id })
  return Promise.all(
    fans.map(({ id }) =>
      new SignJWT({})
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(id)
        .setIssuer('krikbuzz-live')
        .setAudience('krikbuzz-api')
        .setIssuedAt()
        .setExpirationTime('15m')
        .sign(Buffer.from(key, 'hex')),
    ),
  )
}

export async function predictionLoad(c: Cluster, origins: string[]) {
  const tokens = await c.players(50)
  const requests: Promise<void>[] = []
  const latencies: number[] = []
  const windows = new Set<string>()
  let failed = 0
  async function submit(window: NonNullable<LiveScore['predictionWindow']>, i: number) {
    const { gameId, innings, over } = window
    // Half the crowd responds immediately. The other half overlaps the next
    // writer tick, except for the short window before a new game's first ball.
    if (over > 1 && i >= 25) await delay(2450)
    const start = performance.now()
    const response = await fetch(origins[i % 2] + '/api/matches/demo/predictions', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + tokens[i],
        'content-type': 'application/json',
        'x-game-id': String(gameId),
      },
      body: JSON.stringify({ innings, over, bucket: buckets[i % 3] }),
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    })
    assert.equal(response.status, 201)
    const result = prediction.parse(await response.json())
    assert.equal(result.gameId, gameId)
    assert.equal(result.status, 'pending')
    latencies.push(performance.now() - start)
  }
  function offer() {
    const window = c.fans[0]!.receipts.at(-1)?.ball.after?.predictionWindow
    if (!window) return
    const key = JSON.stringify(window)
    if (windows.has(key)) return
    windows.add(key)
    for (let i = 0; i < tokens.length; i++)
      requests.push(
        submit(window, i).catch(() => {
          failed++
        }),
      )
  }
  const timer = setInterval(offer, 10)
  async function verify() {
    clearInterval(timer)
    await Promise.all(requests)
    assert.equal(failed, 0)
    const { rows } = await c.pool.query(
      'select status, count(*)::int as n from predictions group by status order by status',
    )
    assert.equal(
      rows.reduce((n, row) => n + row.n, 0),
      windows.size * 50,
    )
    assert(rows.some((row) => row.status === 'scored' && row.n >= 250))
    const current = await readLeaderboard(c.db, 'demo')
    assert.equal(current?.leaderboard.length, 50)
    for (const fan of c.fans) {
      assert(fan.boards.some((b) => b.gameId === 1 && b.leaderboard?.length === 50))
      assert(fan.boards.some((b) => b.gameId === 2 && b.leaderboard?.length === 0))
      assert.deepEqual(fan.boards.at(-1)?.leaderboard, current?.leaderboard)
    }
    return {
      windows: windows.size,
      posts: latencies.length,
      postMs: distribution(latencies),
      rows,
      eventsPerFan: c.fans[0]!.boards.length,
    }
  }
  return { verify, stop: () => clearInterval(timer) }
}
