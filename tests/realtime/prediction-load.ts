import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { SignJWT } from 'jose'
import { buckets, prediction, type LiveScore } from '@krikbuzz/shared'
import { users } from '../../server/src/schema.js'
import { readLeaderboard } from '../../server/src/predictions.js'
import type { Cluster } from './cluster.js'
import type { viewers } from './viewers.js'
import { distribution } from './loopback.js'

type Window = NonNullable<LiveScore['predictionWindow']>
export const windowKey = ({ gameId, innings, over }: Window) => [gameId, innings, over].join('-')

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
        .setExpirationTime('20m')
        .sign(Buffer.from(key, 'hex')),
    ),
  )
}

export async function predictionLoad(
  c: Cluster,
  origins: string[],
  tokens: string[],
  views?: Awaited<ReturnType<typeof viewers>>,
) {
  const requests: Promise<void>[] = []
  const latencies: number[] = []
  const windows = new Set<string>()
  let failed = 0
  async function submit(window: Window, i: number) {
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
  let last = 0
  function track(work: Promise<unknown>) {
    requests.push(
      work.then(
        () => {},
        () => {
          failed++
        },
      ),
    )
  }
  function offer() {
    const ball = c.fans[0]!.receipts.at(-1)?.ball
    if (!ball || ball.seq === last) return
    last = ball.seq
    if (views) track(views.onBall(last))
    const scored = (ball.overEnded || ball.inningsEnded) && windows.has(windowKey(ball))
    const window = ball.after?.predictionWindow
    const open = window && !windows.has(windowKey(window))
    if (open) windows.add(windowKey(window))
    for (let i = 0; i < tokens.length; i++) {
      const read = scored && views?.refresh(ball, i)
      // Predict waits for the new game's initial board before enabling picks.
      if (open) track(read ? read.then(() => submit(window, i)) : submit(window, i))
      else if (read) track(read)
    }
  }
  const timer = setInterval(offer, 10)
  async function verify() {
    clearInterval(timer)
    await Promise.all(requests)
    assert.equal(failed, 0)
    assert.equal(windows.size, 9)
    assert.equal(latencies.length, 450)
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
