import { once } from 'node:events'
import type { Socket } from 'node:net'
import {
  ballsResponse,
  liveScoreFromSnapshot,
  matchesResponse,
  publicBall,
  socketReady,
  type PublicBall,
} from '@krikbuzz/shared'
import { eq } from 'drizzle-orm'
import type { PoolClient } from 'pg'
import { afterEach, expect, it } from 'vitest'
import WebSocket from 'ws'
import { createApp } from '../../server/src/app.js'
import type { RealtimeOptions } from '../../server/src/realtime.js'
import { balls as deliveries } from '../../server/src/schema.js'
import { advanceMatch, intervalMs } from '../../server/src/writer.js'
import { isolatedMatch } from '../match-fixture.js'

let fixture: Awaited<ReturnType<typeof isolatedMatch>>
let app: ReturnType<typeof createApp>
let origin: string
let firstDue: number
const cleanup: (() => void)[] = []
const socketErrors: unknown[] = []
const wait = { interval: 10, timeout: 4000 }

async function start(options: RealtimeOptions = {}) {
  fixture = await isolatedMatch()
  app = createApp(
    { db: fixture.db, check: async () => {}, close: async () => {} },
    false,
    undefined,
    options,
  )
  origin = await app.listen({ host: '127.0.0.1', port: 0 })
  firstDue = Date.now() + 60000
}

afterEach(async () => {
  for (const release of cleanup.splice(0)) release()
  try {
    await app?.close()
  } finally {
    await fixture?.close()
  }
  expect(socketErrors.splice(0)).toEqual([])
})

async function commit(first: number, last = first) {
  for (let seq = first; seq <= last; seq++) {
    const step = await advanceMatch(
      fixture.db,
      'demo',
      'auto',
      new Date(firstDue + seq * intervalMs),
    )
    expect(step).toMatchObject({ kind: 'committed', seq })
  }
}

function gate() {
  let release!: () => void
  let entered = false
  const blocked = new Promise<void>((resolve) => (release = resolve))
  cleanup.push(release)
  return {
    pause() {
      entered = true
      return blocked
    },
    reached: () => expect.poll(() => entered, wait).toBe(true),
    release,
  }
}

function watch(since?: number, id = 'demo', autoPong = true) {
  const query = '/ws?matchId=' + id + (since === undefined ? '' : '&since=' + since)
  const ws = new WebSocket(origin.replace('http:', 'ws:') + query, { autoPong })
  cleanup.push(() => ws.terminate())
  const balls: PublicBall[] = []
  const ready: number[] = []
  const closed = new Promise<number>((resolve) => ws.once('close', resolve))
  ws.on('error', (error) => socketErrors.push(error))
  ws.on('message', (raw, binary) => {
    try {
      expect(binary).toBe(false)
      const message = JSON.parse(raw.toString())
      if (message.type === 'ball') balls.push(publicBall.parse(message))
      else {
        const { matchId, through } = socketReady.parse(message)
        expect(matchId).toBe(id)
        expect(through).toBe(balls.at(-1)?.seq ?? since ?? 0)
        ready.push(through)
      }
    } catch (error) {
      socketErrors.push(error)
    }
  })
  return {
    ws,
    closed,
    balls,
    sequences: () => balls.map((b) => b.seq),
    ready: (seq: number) => expect.poll(() => ready, wait).toEqual([seq]),
    through: (seq: number) => expect.poll(() => balls.at(-1)?.seq, wait).toBe(seq),
  }
}

it('rejects malformed upgrades, unknown matches, impossible cursors and client writes', async () => {
  await start()
  async function rejected(path: string, status: number) {
    const ws = new WebSocket(origin.replace('http:', 'ws:') + path)
    cleanup.push(() => ws.terminate())
    await expect(once(ws, 'open'), path).rejects.toThrow('Unexpected server response: ' + status)
  }
  await rejected('/other?matchId=demo', 404)
  for (const query of [
    '',
    'since=0',
    'matchId=',
    'matchId=demo&matchId=demo',
    'matchId=a%2Fb',
    'matchId=demo%20',
    ...['', '-1', '-0', '1.2', '+1', '0x10', '1e1', '2a', '9007199254740992', '0&since=1'].map(
      (cursor) => 'matchId=demo&since=' + cursor,
    ),
  ])
    await rejected('/ws?' + query, 400)
  expect(await watch(0, 'unknown').closed).toBe(4404)
  expect(await watch(1).closed).toBe(4409)
  const writer = watch()
  await writer.ready(0)
  expect(writer.ws.extensions).toBe('')
  writer.ws.send(JSON.stringify({ type: 'ball', role: 'admin', seq: 1 }))
  expect(await writer.closed).toBe(1008)
  const large = watch()
  await large.ready(0)
  large.ws.send(Buffer.alloc(65536))
  expect(await large.closed).toBe(1009)
  expect((await fixture.pool.query('SELECT seq FROM balls')).rows).toEqual([])
})

it('exposes only committed deliveries to all guests, including separate wides, exactly as HTTP does', async () => {
  await start()
  await commit(1, 55)
  const first = watch(55)
  await first.ready(55)
  const second = await fixture.db.transaction(async (tx) => {
    const step = await advanceMatch(tx, 'demo', 'auto', new Date(firstDue + 56 * intervalMs))
    expect(step).toMatchObject({ kind: 'committed', seq: 56 })
    const fan = watch(55)
    await fan.ready(55)
    expect(first.balls).toEqual([])
    expect(fan.balls).toEqual([])
    return fan
  })
  await commit(57)
  await Promise.all([first.through(57), second.through(57)])
  const response = await fetch(origin + '/api/matches/demo/balls?since=55')
  const { balls } = ballsResponse.parse(await response.json())
  expect(first.balls).toEqual(balls)
  expect(second.balls).toEqual(balls)
  expect(balls).toMatchObject([
    {
      type: 'ball',
      seq: 56,
      matchId: 'demo',
      isLegal: false,
      extrasType: 'wide',
      commentaryStatus: 'pending',
    },
    {
      type: 'ball',
      seq: 57,
      matchId: 'demo',
      isLegal: false,
      extrasType: 'wide',
      commentary: null,
    },
  ])
  expect(balls[0]!.overs).toBe(balls[1]!.overs)
  const snapshot = matchesResponse.parse(await (await fetch(origin + '/api/matches')).json())
  expect(balls[1]!.after).toEqual(liveScoreFromSnapshot(snapshot.matches[0]!))
  expect(
    (await fixture.pool.query('SELECT seq FROM balls WHERE published_at IS NOT NULL')).rows,
  ).toEqual([])
}, 20000)

it('buffers before capturing the watermark and drains arrivals before returning to live', async () => {
  const registration = gate()
  const replay = gate()
  let pauseRegistration = false
  let pauseReplay = false
  await start({
    hooks: {
      async registered() {
        if (pauseRegistration) await registration.pause()
      },
      async captured(through) {
        if (pauseReplay && through === 105) await replay.pause()
      },
    },
  })
  await commit(1, 100)
  const fan = watch(99)
  await fan.ready(100)
  expect(fan.sequences()).toEqual([100])
  fan.ws.close()
  await fan.closed
  await commit(101, 105)
  const live = watch(100)
  await live.ready(105)
  expect(live.sequences()).toEqual([101, 102, 103, 104, 105])

  pauseReplay = true
  const delayed = watch(100)
  await replay.reached()
  await commit(106, 107)
  await live.through(107)
  expect(delayed.balls).toEqual([])
  replay.release()
  await delayed.ready(107)
  expect(delayed.sequences()).toEqual([101, 102, 103, 104, 105, 106, 107])

  pauseRegistration = true
  const overlapping = watch(107)
  await registration.reached()
  await commit(108)
  await live.through(108)
  registration.release()
  await overlapping.ready(108)
  await commit(109)
  await Promise.all([live.through(109), delayed.through(109), overlapping.through(109)])
  expect(overlapping.sequences()).toEqual([108, 109])
  expect(live.sequences()).toEqual([101, 102, 103, 104, 105, 106, 107, 108, 109])
  expect(delayed.balls).toEqual(live.balls)
}, 30000)

it('resumes across a change of game without rewriting the final score', async () => {
  await start()
  // Seed 1 ends the chase at 250.
  await commit(1, 248)
  const fan = watch(247)
  await fan.ready(248)
  fan.ws.close()
  await fan.closed
  await commit(249, 252)
  const resumed = watch(248)
  await resumed.ready(252)
  expect(resumed.balls).toMatchObject([
    { seq: 249, gameId: 1, innings: 2 },
    {
      seq: 250,
      gameId: 1,
      innings: 2,
      gameEnded: true,
      score: { innings: 2 },
      after: { gameId: 2, innings: 1, runs: 0 },
    },
    { seq: 251, gameId: 2, innings: 1, delivery: 1 },
    { seq: 252, gameId: 2, innings: 1, delivery: 2 },
  ])
  expect(resumed.balls[1]!.score.runs).toBeGreaterThan(0)
  expect(resumed.balls[1]!.result).toBeTruthy()
}, 60000)

it('fills a missed notification from the next hint and replays more than 1,000 balls from zero', async () => {
  const hints: number[] = []
  let listening = false
  await start({
    pollMs: 120000,
    hooks: {
      listener() {
        listening = true
      },
      hint(seq) {
        hints.push(seq)
        return seq !== 501
      },
    },
  })
  await commit(1, 499)
  const live = watch(499)
  await live.ready(499)
  await expect.poll(() => listening, wait).toBe(true)
  await commit(500)
  await live.through(500)
  await commit(501)
  await expect.poll(() => hints.at(-1), wait).toBe(501)
  expect(live.sequences()).toEqual([500])
  await commit(502)
  await live.through(502)
  expect(live.sequences()).toEqual([500, 501, 502])
  expect(hints.at(-1)).toBe(502)
  live.ws.close()
  await live.closed

  await commit(503, 1001)
  const full = watch()
  await full.ready(1001)
  expect(full.sequences()).toEqual(Array.from({ length: 1001 }, (_, i) => i + 1))
}, 120000)

it('recovers a lost tail on the shared poll and serializes a retry with repeated and newer hints', async () => {
  const fetching = gate()
  const sent: number[] = []
  const hints: number[] = []
  let attempts = 0
  let listening = false
  await start({
    hooks: {
      listener() {
        listening = true
      },
      hint(seq) {
        hints.push(seq)
        return seq !== 1
      },
      async dispatch(since) {
        if (since !== 1) return
        if (++attempts === 1) throw new Error('Temporary read failure')
        await fetching.pause()
      },
      dispatched(seq) {
        sent.push(seq)
      },
    },
  })
  const first = watch(0)
  const second = watch(0)
  await Promise.all([first.ready(0), second.ready(0)])
  await expect.poll(() => listening, wait).toBe(true)
  await commit(1)
  await Promise.all([first.through(1), second.through(1)])
  expect(hints).toEqual([1])
  await commit(2)
  await fetching.reached()
  await fixture.pool.query(
    "SELECT pg_notify('krikbuzz_balls', json_build_object('schema',current_schema(),'matchId','demo','seq',2)::text)",
  )
  await commit(3)
  await expect.poll(() => hints, wait).toEqual([1, 2, 2, 3])
  expect(sent).toEqual([1])
  fetching.release()
  await Promise.all([first.through(3), second.through(3)])
  expect(attempts).toBe(2)
  expect(sent).toEqual([1, 2, 3])
  expect(first.sequences()).toEqual([1, 2, 3])
  expect(second.balls).toEqual(first.balls)
})

it('never advances across a missing database row and retries after the gap is repaired', async () => {
  const attempts: number[] = []
  await start({
    hooks: {
      async dispatch(since) {
        attempts.push(since)
      },
    },
  })
  const live = watch(0)
  await live.ready(0)
  // Simulate inconsistent storage atomically so no reader can observe a healthy prefix.
  const [missing] = await fixture.db.transaction(async (tx) => {
    for (const seq of [1, 2]) {
      const step = await advanceMatch(tx, 'demo', 'auto', new Date(firstDue + seq * intervalMs))
      expect(step).toMatchObject({ kind: 'committed', seq })
    }
    return tx.delete(deliveries).where(eq(deliveries.seq, 1)).returning()
  })
  const replay = watch(0)
  expect(await replay.closed).toBe(1013)
  expect(replay.balls).toEqual([])
  await expect.poll(() => attempts.length, wait).toBeGreaterThanOrEqual(2)
  expect(attempts.every((seq) => seq === 0)).toBe(true)
  expect(live.balls).toEqual([])
  await fixture.db.insert(deliveries).values(missing!)
  await live.through(2)
  expect(live.sequences()).toEqual([1, 2])
})

it('reconciles on a new PostgreSQL listener after losing its dedicated connection', async () => {
  const listeners: PoolClient[] = []
  const hints: number[] = []
  await start({
    pollMs: 60000,
    hooks: {
      listener(client) {
        listeners.push(client)
      },
      hint(seq) {
        hints.push(seq)
        return true
      },
    },
  })
  const fan = watch(0)
  await fan.ready(0)
  await expect.poll(() => listeners.length, wait).toBe(1)
  await fixture.db.transaction(async (tx) => {
    const step = await advanceMatch(tx, 'demo', 'auto', new Date(firstDue + intervalMs))
    expect(step).toMatchObject({ kind: 'committed', seq: 1 })
    // Drop only the fixture's LISTEN session just before the outer commit publishes the hint.
    await expect(
      listeners[0]!.query('SELECT pg_terminate_backend(pg_backend_pid())'),
    ).rejects.toMatchObject({ code: '57P01' })
  })
  await expect.poll(() => listeners.length, wait).toBe(2)
  await fan.through(1)
  await commit(2)
  await fan.through(2)
  expect(hints).toEqual([2])
  expect(fan.sequences()).toEqual([1, 2])
})

it('closes only the blocked reader and lets it resume after live peers have progressed', async () => {
  await start({ maxBufferedBytes: 8192 })
  let stream!: Socket
  app.server.once('connection', (socket) => (stream = socket))
  const slow = watch(0)
  await slow.ready(0)
  const fast = watch(0)
  await fast.ready(0)
  // Cork this TCP stream to fill ws.bufferedAmount deterministically even on loopback.
  slow.ws.pause()
  stream.cork()
  try {
    await commit(1, 8)
    await fast.through(8)
    expect(fast.sequences()).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  } finally {
    stream.uncork()
    slow.ws.resume()
  }
  expect(await slow.closed).toBe(1013)
  const resumed = watch(slow.balls.at(-1)?.seq ?? 0)
  await resumed.ready(8)
  expect([...slow.balls, ...resumed.balls]).toEqual(fast.balls)
})

it('cleans up interrupted replay and stale sockets and shuts down with a healthy client', async () => {
  let active = 0
  const replay = gate()
  await start({
    heartbeatMs: 150,
    hooks: {
      count(n) {
        active = n
      },
      async captured() {
        await replay.pause()
      },
    },
  })
  await commit(1)
  const interrupted = watch(0)
  await replay.reached()
  interrupted.ws.terminate()
  await expect.poll(() => active, wait).toBe(0)
  replay.release()
  const healthy = watch(0)
  const stale = watch(1, 'demo', false)
  await Promise.all([healthy.ready(1), stale.ready(1)])
  expect(await stale.closed).toBe(1006)
  await expect.poll(() => active, wait).toBe(1)
  await app.close()
  expect(await healthy.closed).toBe(1001)
  expect(active).toBe(0)
})
