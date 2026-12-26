import assert from 'node:assert/strict'
import { buckets, leaderboardResponse, predictionPoints, type PublicBall } from '@krikbuzz/shared'
import { join, received } from './cluster.js'
import { recoverChat, expectedChatMessages } from './chat-load.js'
import { Fan } from './fan.js'
import { distribution } from './loopback.js'
import { clientEvidence, compare, type Commit } from './measurement.js'
import { completeSession } from './session.js'

// Keep the 50 signed-in sockets live throughout. Two extra guest tabs cross
// hubs during the game reset, when picks and personal refreshes overlap.
export async function viewers(origins: string[], tokens: string[], since: number, chat = false) {
  const guests = origins.map(() => new Fan(since))
  const recovery = new Map<Fan, Awaited<ReturnType<typeof recoverChat>>>()
  const initial: number[] = []
  const refresh: number[] = []
  const guestReads: number[] = []
  const gap = { since: 248, through: 250 }
  async function read(origin: string, seq: number, fan?: number, closing?: PublicBall) {
    const start = performance.now()
    const response = await fetch(origin + '/api/matches/demo/leaderboard', {
      headers: fan === undefined ? {} : { authorization: 'Bearer ' + tokens[fan] },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const board = leaderboardResponse.parse(await response.json())
    const ms = performance.now() - start
    assert.equal(board.through, seq)
    if (fan === undefined) {
      assert.equal(board.predictions, undefined)
      guestReads.push(ms)
    } else {
      assert(board.predictions)
      const bucket = buckets[fan % 3]!
      assert(board.predictions.every((p) => p.bucket === bucket))
      if (closing) {
        const result = board.predictions.find(
          (p) =>
            p.gameId === closing.gameId && p.innings === closing.innings && p.over === closing.over,
        )
        assert(result?.status === 'scored' && result.actualBucket)
        assert.equal(result.points, predictionPoints(bucket, result.actualBucket))
        assert.equal(board.gameId, closing.after!.gameId)
        refresh.push(ms)
      } else {
        assert.equal(board.predictions.length, 0)
        initial.push(ms)
      }
    }
    return board
  }

  async function connect(i: number, seq: number) {
    const origin = origins[i]!
    const guest = guests[seq === since ? i : 1 - i]!
    await join([guest], origin, seq)
    if (chat && seq === gap.through) recovery.set(guest, await recoverChat(origin, guest))
    const board = await read(origin, seq)
    assert.deepEqual(board.leaderboard, [])
    assert.equal(board.gameId, seq === since ? 1 : 2)
  }
  try {
    await Promise.all([
      ...origins.map((_, i) => connect(i, since)),
      ...tokens.map((_, i) => read(origins[i % 2]!, since, i)),
    ])
  } catch {
    for (const guest of guests) guest.socket?.terminate()
    throw new Error('Could not open prediction views')
  }
  return {
    evidence: (ledger: PublicBall[], times: Map<number, Commit>) =>
      clientEvidence(guests, ledger, times, gap),
    async onBall(seq: number) {
      if (seq === gap.since) {
        await received(guests, seq)
        await Promise.all(guests.map((g) => g.disconnect()))
      }
      if (seq === gap.through) await Promise.all(origins.map((_, i) => connect(i, seq)))
    },
    refresh(ball: PublicBall, i: number) {
      return read(origins[i % 2]!, ball.seq, i, ball)
    },
    async verify(ledger: PublicBall[], times: Map<number, Commit>) {
      await Promise.all(guests.map((g) => g.disconnect()))
      const replayed = (ball: PublicBall) => ball.seq > gap.since && ball.seq <= gap.through
      const replay = compare(guests, ledger.filter(replayed), times, true)
      const live = compare(
        guests,
        ledger.filter((b) => !replayed(b)),
        times,
      )
      if (!live.passed || !replay.passed)
        console.error(JSON.stringify({ guestLive: live.report, guestReplay: replay.report }))
      assert(live.passed && replay.passed)
      for (const guest of guests) {
        if (chat) {
          const backfill = recovery.get(guest)!
          assert(backfill.length > 0)
          const messages = new Map(
            [...guest.chat.map((r) => r.message), ...backfill].map((m) => [m.id, m.position]),
          )
          assert.deepEqual(
            [...messages.values()].sort((a, b) => a - b),
            Array.from({ length: expectedChatMessages }, (_, i) => i + 1),
          )
        }
        assert(completeSession(guest, since, ledger.at(-1)!.seq, [gap]))
        assert(guest.boards.some((b) => b.gameId === 1 && b.leaderboard?.length === 50))
        assert(guest.boards.some((b) => b.gameId === 2 && b.leaderboard?.length === 50))
      }
      assert.equal(refresh.length, 350)
      return {
        recoveredChat: chat ? [...recovery.values()].map((rows) => rows.length) : undefined,
        initialMs: distribution(initial),
        results: refresh.length,
        resultMs: distribution(refresh),
        guestReads: guestReads.length,
        guestMs: distribution(guestReads),
        reconnectMs: distribution(guests.map((g) => g.ready!.duration)),
        replay: replay.report,
        live: live.report,
      }
    },
    stop() {
      for (const guest of guests) guest.socket?.terminate()
    },
  }
}
