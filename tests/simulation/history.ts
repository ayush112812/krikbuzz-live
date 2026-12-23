import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { Server, ServerResponse } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { ballsResponse } from '@krikbuzz/shared'
import type pg from 'pg'
import type { Ball } from '../../server/src/cricket/game.js'

async function until(condition: () => boolean, message: string) {
  const deadline = performance.now() + 5000
  while (!condition()) {
    assert(performance.now() < deadline, message)
    await delay(10)
  }
}

// Cork the real HTTP socket so even a fast loopback connection has to wait for drain.
async function pausedReplay(
  server: Server,
  pool: pg.Pool,
  url: string,
  commit?: () => Promise<void>,
) {
  const controller = new AbortController()
  const timeout = AbortSignal.timeout(10000)
  const arrived = once(server, 'request', { signal: timeout })
  const pending = fetch(url, { signal: AbortSignal.any([controller.signal, timeout]) })
  const [, response] = (await arrived) as [unknown, ServerResponse]
  response.cork()
  const poolIdle = () => pool.totalCount === pool.idleCount && pool.waitingCount === 0
  try {
    await until(
      () => response.writableNeedDrain && poolIdle(),
      'Replay must release the database while blocked on HTTP',
    )
    if (commit) {
      await commit()
      response.uncork()
      return read(await pending)
    }

    const closed = once(response, 'close', { signal: timeout })
    controller.abort()
    await assert.rejects(pending, { name: 'AbortError' })
    await closed
    assert.equal(response.writableFinished, false)
    await until(poolIdle, 'Replay retained a connection after disconnect')
    return []
  } finally {
    if (response.writableCorked) response.uncork()
  }
}

async function read(response: Response) {
  assert.equal(response.status, 200)
  return ballsResponse.parse(await response.json()).balls
}

export async function verifyHistory(
  server: Server,
  pool: pg.Pool,
  origin: string,
  expected: Ball[],
  commitLast: () => Promise<void>,
) {
  const url = origin + '/api/matches/demo/balls?since='
  const end = expected.length
  assert(end > 1001)
  const pinned = await pausedReplay(server, pool, url + '0', commitLast)
  assert.equal(pinned.length, end - 1)
  await pausedReplay(server, pool, url + '0')

  const all = await read(await fetch(url + '0'))
  assert.equal(all.length, end)
  assert.deepEqual(pinned, all.slice(0, -1))
  for (const [index, ball] of expected.entries()) {
    assert.partialDeepStrictEqual(all[index], {
      ...ball,
      seq: index + 1,
      matchId: 'demo',
      type: 'ball',
      overs: ball.score.overs,
      commentaryStatus: 'pending',
      commentary: null,
    })
  }

  // Exercise an exclusive cursor immediately before a change of game and both sides of a batch.
  const beforeRollover = expected.findIndex((b) => b.gameId === 2) - 1
  assert(beforeRollover > 0)
  for (const since of [beforeRollover, end - 1000, end - 501, end - 500, end - 499, end, end + 1]) {
    const suffix = await read(await fetch(url + since))
    assert.deepEqual(suffix, all.slice(since))
  }
  return { replayed: all.length, pinnedThrough: pinned.length, abortedWhileBlocked: true }
}
