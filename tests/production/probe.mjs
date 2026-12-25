// Run on the edge network only. PostgreSQL and this receiver share the Linux
// kernel clock, including on Docker Desktop where the host clock can differ.
import assert from 'node:assert/strict'
import { lookup } from 'node:dns/promises'
import { readFileSync } from 'node:fs'
import { request } from 'node:https'
import { setTimeout as sleep } from 'node:timers/promises'
import WebSocket from 'ws'

const ca = readFileSync(0)
const { address } = await lookup('caddy', { family: 4 })
const options = { ca, servername: 'localhost', headers: { host: 'localhost:8443' } }
const hubs = new Set()
const balls = '/api/matches/demo/balls?since='

function api(path, attempt) {
  return new Promise((resolve, reject) => {
    const headers = { ...options.headers }
    if (attempt)
      Object.assign(headers, {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '192.0.2.' + attempt + ', 192.0.2.99',
        'X-Real-IP': '192.0.2.' + attempt,
        Forwarded: 'for=192.0.2.' + attempt,
      })
    const req = request(
      {
        ...options,
        headers,
        hostname: address,
        port: 8443,
        path,
        method: attempt ? 'POST' : 'GET',
        signal: AbortSignal.timeout(8000),
      },
      (res) => {
        hubs.add(res.headers['x-krikbuzz-hub'])
        let data = ''
        res.on('error', reject)
        res.on('data', (chunk) => {
          data += chunk
        })
        res.on('end', () => resolve({ status: res.statusCode, data }))
      },
    )
    req.on('error', reject)
    req.end(attempt ? '{}' : undefined)
  })
}

async function get(path) {
  const result = await api(path)
  assert.equal(result.status, 200)
  return JSON.parse(result.data)
}

async function watermark() {
  return (await get('/api/matches')).matches.find((m) => m.id === 'demo').latestSeq
}

async function limits() {
  // The other source has exhausted its allowance while this container starts.
  for (let i = 1; i <= 21; i++) {
    const path = '/api/auth/' + (i % 2 ? 'login' : 'signup')
    assert.equal((await api(path, i)).status, i === 21 ? 429 : 400)
  }
  assert.deepEqual([...hubs].sort(), ['api-a', 'api-b'])
  console.log('Independent second address reached 429 on attempt 21 across both hubs')
}

function distribution(samples) {
  samples.sort((a, b) => a - b)
  const p = (n) => samples[Math.ceil(samples.length * n) - 1]
  return { min: samples[0], p50: p(0.5), p95: p(0.95), p99: p(0.99), max: samples.at(-1) }
}

async function waitFor(predicate, ms = 10000) {
  const until = performance.now() + ms
  while (!predicate()) {
    assert(performance.now() < until, 'Timed out waiting for deliveries')
    await sleep(25)
  }
}

async function fanout() {
  const initial = await watermark()
  const viewers = Array.from({ length: 50 }, () => ({ cursor: initial, receipts: [] }))
  let closes = 0,
    errors = 0
  function connect(viewer) {
    const start = performance.now()
    viewer.ready = false
    const ws = new WebSocket(
      'wss://' + address + ':8443/ws?matchId=demo&since=' + viewer.cursor,
      options,
    )
    viewer.ws = ws
    ws.on('error', () => errors++)
    ws.on('close', () => {
      if (viewer.ws === ws) closes++
    })
    ws.on('message', (data) => {
      const at = Date.now()
      const ball = JSON.parse(data)
      if (ball.type === 'ready') {
        assert.equal(ball.through, viewer.cursor)
        viewer.ready = true
        viewer.joinMs = performance.now() - start
      } else if (ball.type === 'ball') {
        viewer.receipts.push({ at, ball, live: viewer.ready })
        viewer.cursor = ball.seq
      }
    })
  }
  function disconnect(viewer) {
    viewer.ws.close()
    viewer.ws = null
  }
  viewers.forEach(connect)
  await waitFor(() => viewers.every((v) => v.ready))
  const since = await watermark()
  const through = since + 50
  await waitFor(() => viewers.every((v) => v.cursor >= through), 155000)
  const returning = viewers.slice(0, 10)
  returning.forEach(disconnect)
  await sleep(15000)
  const offlineEnd = await watermark()
  assert(offlineEnd > through)
  returning.forEach(connect)
  await waitFor(() => returning.every((v) => v.ready && v.cursor >= offlineEnd))
  const end = (await watermark()) + 2
  await waitFor(() => viewers.every((v) => v.cursor >= end))
  await sleep(300)
  viewers.forEach(disconnect)
  const ledger = (await get(balls + since)).balls.filter((b) => b.seq <= end)
  assert.equal(ledger.length, end - since)
  ledger.forEach((b, i) => assert.equal(b.seq, since + i + 1))
  const intervals = ledger
    .slice(1)
    .map((b, i) => Date.parse(b.createdAt) - Date.parse(ledger[i].createdAt))
  const gaps = intervals.flatMap((ms, i) =>
    ms > 3000 || ms <= 0 ? [{ seq: ledger[i + 1].seq, ms }] : [],
  )
  const stable = [],
    recovery = []
  let replay = 0,
    missing = 0,
    duplicates = 0,
    inversions = 0,
    mismatches = 0
  for (const v of viewers) {
    const received = v.receipts.filter((r) => r.ball.seq > since && r.ball.seq <= end)
    const seen = new Set()
    let previous = since
    for (const { at, ball, live } of received) {
      if (seen.has(ball.seq)) duplicates++
      if (ball.seq < previous) inversions++
      seen.add(ball.seq)
      previous = ball.seq
      try {
        assert.deepEqual(ball, ledger[ball.seq - since - 1])
      } catch {
        mismatches++
      }
      if (!live) replay++
      else (ball.seq <= through ? stable : recovery).push(at - Date.parse(ball.createdAt))
    }
    missing += ledger.filter((b) => !seen.has(b.seq)).length
  }
  const live = [...stable, ...recovery]
  console.log(
    JSON.stringify({
      since,
      through,
      end,
      receipts: stable.length,
      gaps,
      liveMs: distribution(stable),
      intervalsMs: distribution(intervals),
      reconnects: returning.length,
      catchUpMs: distribution(returning.map((v) => v.joinMs)),
      replay,
      otherLive: recovery.length,
      otherLiveMs: distribution(recovery),
      missing,
      duplicates,
      inversions,
      mismatches,
      closes,
      errors,
      overBudget: live.filter((ms) => ms >= 1000).length,
    }),
  )
  assert.equal(stable.length, 2500)
  assert.equal(missing + duplicates + inversions + mismatches + closes + errors, 0)
  assert.equal(live.length + replay, 50 * (end - since))
  assert(replay >= 10 * (offlineEnd - through))
  assert(live.every((ms) => ms >= 0 && ms < 1000))
  assert(intervals.every((ms) => ms > 0 && ms <= 3000))
}

if (process.argv[2] === 'limits') await limits()
else await fanout()
