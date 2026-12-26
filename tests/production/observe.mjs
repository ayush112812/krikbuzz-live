// External, read-only measurement. No test stack, database, auth or simulator.
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import WebSocket from 'ws'
import {
  ballsResponse,
  chatEvent,
  chatSync,
  commentaryEvent,
  inningsSummary,
  leaderboardEvent,
  matchesResponse,
  publicBall,
  socketReady,
} from '@krikbuzz/shared'

export function distribution(values) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const p = (fraction) => sorted[Math.ceil(sorted.length * fraction) - 1]
  const mid = (sorted.length - 1) / 2
  return {
    min: sorted[0],
    median: (sorted[Math.floor(mid)] + sorted[Math.ceil(mid)]) / 2,
    p95: p(0.95),
    p99: p(0.99),
    max: sorted.at(-1),
  }
}

// For a timestamp sampled remotely during [send, receive], the server clock
// minus our monotonic clock lies in [remote-receive, remote-send]. No assumption
// about symmetric paths. Allow 1 ms rounding plus 1 ms/s relative drift.
// Reject missing, distant or inconsistent brackets instead of claiming a pass.
export function latencyBounds(samples, at, created) {
  const before = samples.findLast((s) => s.receive <= at)
  const after = samples.find((s) => s.send >= at)
  if (!before || !after || at - before.send > 15000 || after.receive - at > 15000) return null
  let low = -Infinity,
    high = Infinity
  for (const { send, receive, remote } of [before, after]) {
    if (![send, receive, remote, at, created].every(Number.isFinite) || receive < send) return null
    const tolerance = 1 + Math.max(Math.abs(at - send), Math.abs(at - receive)) / 1000
    low = Math.max(low, remote - receive - tolerance)
    high = Math.min(high, remote - send + tolerance)
  }
  // PostgreSQL floors creation to whole milliseconds before commit.
  if (low > high || at + high < created) return null
  return { lower: Math.max(0, at + low - created - 1), upper: at + high - created }
}

function immutable(ball) {
  const facts = { ...ball }
  delete facts.commentary
  delete facts.commentaryStatus
  return facts
}

export function compare(viewers, history, samples) {
  const expected = viewers.length * history.length
  const first = history[0].seq
  const upper = [],
    lower = [],
    intervals = []
  let received = 0,
    missing = 0,
    duplicates = 0,
    inversions = 0,
    mismatches = 0,
    replayed = 0,
    uncertain = 0
  for (const [i, b] of history.entries()) {
    assert(b.seq === first + i && b.matchId === 'demo')
    if (i) intervals.push(Date.parse(b.createdAt) - Date.parse(history[i - 1].createdAt))
  }
  for (const { receipts } of viewers) {
    const seen = new Set()
    let last = first - 1
    for (const { at, ball, live } of receipts) {
      const b = history[ball.seq - first]
      if (!b) continue
      received++
      if (!live) replayed++
      if (seen.has(ball.seq)) duplicates++
      if (ball.seq < last) inversions++
      seen.add(ball.seq)
      last = ball.seq
      if (
        !isDeepStrictEqual(immutable(ball), immutable(b)) ||
        (ball.commentaryStatus === 'ready' && ball.commentary !== b.commentary)
      )
        mismatches++
      if (live) {
        const range = latencyBounds(samples, at, Date.parse(b.createdAt))
        if (!range) uncertain++
        else {
          lower.push(range.lower)
          upper.push(range.upper)
        }
      }
    }
    missing += history.length - seen.size
  }
  return {
    first,
    last: history.at(-1).seq,
    expected,
    received,
    missing,
    duplicates,
    inversions,
    mismatches,
    replayed,
    uncertain,
    lowerMs: distribution(lower),
    upperMs: distribution(upper),
    upperAtLeast1000: upper.filter((x) => x >= 1000).length,
    lowerAtLeast1000: lower.filter((x) => x >= 1000).length,
    intervalMs: distribution(intervals),
    over3000: intervals.filter((x) => x > 3000).length,
    nonIncreasing: intervals.filter((x) => x <= 0).length,
  }
}

const frameTypes = new Map(
  Object.entries({
    ball: publicBall,
    ready: socketReady,
    commentary: commentaryEvent,
    leaderboard: leaderboardEvent,
    chat: chatEvent,
    chat_sync: chatSync,
    innings_summary: inningsSummary,
  }),
)
const decoder = new TextDecoder('utf-8', { fatal: true })
const now = () => performance.timeOrigin + performance.now()

// readClock returns Unix milliseconds sampled on the database host DURING
// this call. Supply a separate authenticated clock reader on the test machine.
export async function observe(origin, readClock, progress = console.log) {
  const url = new URL(origin)
  assert(url.protocol === 'https:' && origin === url.origin && typeof readClock === 'function')
  assert(process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0')
  const endBy = now() + 20 * 60 * 1000
  const samples = []
  let busy = false,
    clockErrors = 0
  async function sample() {
    if (busy) return
    busy = true
    const send = now()
    try {
      const remote = await readClock()
      const receive = now()
      assert(Number.isFinite(remote))
      samples.push({ send, receive, remote })
    } catch {
      clockErrors++
    } finally {
      busy = false
    }
  }
  async function get(path) {
    const r = await fetch(origin + path, { redirect: 'error', signal: AbortSignal.timeout(8000) })
    assert(r.status === 200)
    return JSON.parse(decoder.decode(await r.arrayBuffer()))
  }
  async function watermark() {
    const result = matchesResponse.parse(await get('/api/matches'))
    return result.matches.find((m) => m.id === 'demo').latestSeq
  }
  async function until(test, ms) {
    const deadline = Math.min(endBy, now() + ms)
    while (!test() && now() < deadline) await sleep(40)
    return test()
  }
  await sample()
  assert(samples.length === 1, 'No initial clock sample')
  const start = await watermark()
  const viewers = Array.from({ length: 50 }, () => ({ cursor: start, receipts: [], ready: false }))
  let errors = 0,
    unexpectedCloses = 0,
    invalid = 0,
    gaps = 0,
    upgrades = 0
  const lines = new Map()
  let duplicateLines = 0
  function connect(v) {
    const began = now()
    v.ready = false
    const socket = new WebSocket('wss://' + url.host + '/ws?matchId=demo&since=' + v.cursor, {
      handshakeTimeout: 8000,
      perMessageDeflate: false,
      maxPayload: 1024 * 1024,
      rejectUnauthorized: true,
    })
    v.socket = socket
    socket.on('upgrade', () => upgrades++)
    socket.on('error', () => errors++)
    socket.on('close', () => {
      if (v.socket === socket) unexpectedCloses++
    })
    socket.on('message', (raw, binary) => {
      const at = now()
      try {
        if (binary) throw Error()
        const b = JSON.parse(decoder.decode(raw))
        if (b.matchId !== 'demo' || !frameTypes.get(b.type)?.safeParse(b).success) throw Error()
        if (b.type === 'ready') {
          if (v.ready || b.through !== v.cursor) invalid++
          v.ready = true
          v.through = b.through
          v.joinMs = at - began
        } else if (b.type === 'ball') {
          if (b.seq !== v.cursor + 1) gaps++
          v.receipts.push({ ball: b, at, live: v.ready })
          if (b.seq === v.cursor + 1) v.cursor = b.seq
        } else if (v === viewers.at(-1) && b.type === 'commentary') {
          if (lines.has(b.seq)) duplicateLines++
          lines.set(b.seq, { at, text: b.commentary, status: b.commentaryStatus })
          if (b.seq === 1)
            progress({ firstCommentary: b.commentaryStatus, afterBallMs: at - v.receipts[0]?.at })
        }
      } catch {
        invalid++
      }
    })
  }
  function close(v) {
    const socket = v.socket
    v.socket = null
    socket?.close()
    return socket
  }
  const timer = setInterval(sample, 4000)
  try {
    viewers.forEach(connect)
    assert(await until(() => viewers.every((v) => v.ready), 15000), 'Initial readiness failed')
    const since = await watermark()
    progress({ clients: viewers.length, since, readyUtc: new Date().toISOString() })
    const reference = viewers.at(-1)
    const returning = viewers.slice(0, 10)
    // Once the minimum sample is complete, use only public chase information
    // to pick a disconnect near the end. Keep the 40 other sockets open.
    const nearEnd = () => {
      const b = reference.receipts.at(-1)?.ball
      return (
        b &&
        b.seq >= since + 120 &&
        (b.gameEnded ||
          (b.innings === 2 &&
            (b.score.ballsRemaining <= 5 || b.score.runsNeeded <= 8 || b.score.wickets >= 9)))
      )
    }
    await until(nearEnd, 15 * 60 * 1000)
    const through = await watermark()
    assert(through >= since + 120, 'Too few committed deliveries')
    await until(() => viewers.every((v) => v.cursor >= through), 3000)
    await sleep(1100)
    progress({ stableThrough: through, disconnecting: 10 })
    const sockets = returning.map(close)
    assert(await until(() => sockets.every((s) => s.readyState === WebSocket.CLOSED), 5000))
    const offline = now()
    const saved = returning.map((v) => v.cursor)
    const rolled = () =>
      reference.receipts.some(
        (r) => r.ball.seq > Math.max(...saved) && r.ball.gameEnded && reference.cursor > r.ball.seq,
      )
    await sleep(15000)
    await until(rolled, Math.min(240000, endBy - now() - 40000))
    const high = await watermark()
    const offlineMs = now() - offline
    returning.forEach(connect)
    await until(() => returning.every((v) => v.ready && v.cursor >= high), 15000)
    const end = (await watermark()) + 3
    await until(() => viewers.every((v) => v.cursor >= end), 18000)
    await sleep(1200)
    viewers.forEach(close)
    clearInterval(timer)
    await until(() => !busy, 5000)
    await sample()
    const ledger = ballsResponse.parse(await get('/api/matches/demo/balls?since=' + start)).balls
    assert(ledger.at(-1)?.seq >= end && ledger[0].seq === start + 1, 'Incomplete HTTP reference')
    const history = ledger.filter((b) => b.seq <= end)
    const stable = compare(
      viewers,
      history.filter((b) => b.seq > since && b.seq <= through),
      samples,
    )
    const total = compare(viewers, history, samples)
    let expectedReplay = 0,
      replayed = 0,
      recovered = 0
    for (const [i, v] of returning.entries()) {
      const lost = v.receipts.filter((r) => r.ball.seq > saved[i] && r.ball.seq <= high)
      expectedReplay += high - saved[i]
      replayed += lost.filter((r) => !r.live).length
      if (
        v.ready &&
        v.through >= high &&
        high - saved[i] >= 2 &&
        lost.length === high - saved[i] &&
        lost.every((r, j) => !r.live && r.ball.seq === saved[i] + j + 1) &&
        v.cursor >= end &&
        v.receipts.some((r) => r.live && r.ball.seq === v.through + 1)
      )
        recovered++
    }
    const completed = history.filter((b) => b.gameEnded).map((b) => b.seq)
    const commentary = history.filter((b) => b.seq <= through)
    const first = reference.receipts.find((r) => r.ball.seq === 1)
    return {
      start,
      since,
      through,
      end,
      clients: viewers.length,
      upgrades,
      errors,
      unexpectedCloses,
      invalid,
      gaps,
      stable,
      total,
      completed,
      clock: {
        samples: samples.length,
        errors: clockErrors,
        rttMs: distribution(samples.map((s) => s.receive - s.send)),
        offsetMidMs: distribution(samples.map((s) => s.remote - (s.send + s.receive) / 2)),
      },
      reconnect: {
        offlineMs,
        saved,
        high,
        expectedReplay,
        replayed,
        recovered,
        rollover: completed.some((seq) => seq > Math.max(...saved) && seq < high),
        readyMs: distribution(returning.filter((v) => v.ready).map((v) => v.joinMs)),
      },
      commentary: {
        through,
        expected: commentary.length,
        duplicateLines,
        matched: commentary.filter(
          (b) => b.commentaryStatus === 'ready' && lines.get(b.seq)?.text === b.commentary,
        ).length,
        firstLive: first?.live,
        firstStatus: first?.ball.commentaryStatus,
        firstEvent: lines.get(1)?.status,
        firstAfterMs: first && lines.has(1) ? lines.get(1).at - first.at : null,
      },
    }
  } finally {
    clearInterval(timer)
    for (const v of viewers) v.socket?.terminate()
  }
}
