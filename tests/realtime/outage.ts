import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { promisify } from 'node:util'
import { ballsResponse } from '@krikbuzz/shared'
import { runOne } from '../../server/src/commentary.js'
import { simulated } from '../commentary/fake.js'
import { readBallBatch } from '../../server/src/replay.js'
import { cluster, eventually, received } from './cluster.js'
import { completeSession, validLatency } from './session.js'
import { distribution } from './loopback.js'

// Disrupt only our own ephemeral loopback container. Leave the shared Compose
// test service and its persistent volume available throughout.
export async function outage() {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const address = probe.address()
  assert(address && typeof address !== 'string')
  probe.close()
  await once(probe, 'close')
  const name = 'krikbuzz-fault-' + randomUUID()
  const docker = (...args: string[]) =>
    promisify(execFile)('docker', args, { timeout: 30000, windowsHide: true })
  let running = false
  async function start() {
    await docker(
      'run',
      '--pull=never',
      '--detach',
      '--rm',
      '--name',
      name,
      '--tmpfs',
      '/data',
      '--publish',
      '127.0.0.1:' + addressPort + ':6379',
      'redis:7.4.8-alpine',
    )
    running = true
    await eventually(async () =>
      docker('exec', name, 'redis-cli', 'ping').then(
        (result) => result.stdout.trim() === 'PONG',
        () => false,
      ),
    )
  }
  async function stop() {
    await docker('stop', '--time', '2', name)
    running = false
  }
  const addressPort = address.port
  const c = await cluster('redis://127.0.0.1:' + addressPort)
  try {
    await start()
    const [a, b, p] = await Promise.all([
      c.worker('A', { chat: true }),
      c.worker('B', { chat: true }),
      c.worker('publisher'),
    ])
    const hubs = [a, b]
    const [token] = await c.players(1)
    const auth = async (url: string) =>
      (
        await fetch(url + '/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
          signal: AbortSignal.timeout(2000),
        })
      ).status
    const healthy = async () => {
      const statuses = await Promise.all(hubs.map((h) => h.status()))
      return (
        statuses.every((s) => s.commands?.ready && s.subscriber?.ready) && (await p.status()).ready
      )
    }
    await eventually(healthy)
    for (const hub of hubs) await c.connect(hub.origin, 0, 3)
    await c.tick()
    await c.drained(1)
    await received(c.fans, 1)
    await eventually(
      async () => (await a.status()).redisHints === 1 && (await b.status()).redisHints === 1,
    )
    // A connected but silent Redis must also have a finite response budget.
    await docker('exec', name, 'redis-cli', 'CLIENT', 'PAUSE', '3000', 'ALL')
    const started = performance.now()
    assert.equal(await auth(a.origin), 503)
    const failedAuthMs = performance.now() - started
    assert(failedAuthMs < 1500)
    await stop()
    await eventually(async () => !(await b.status()).subscriber?.ready && !(await p.status()).ready)
    await c.tick(3)
    await received(c.fans, 4)
    const pending = await c.progress()
    assert.equal(pending.backlog, 3)
    assert.equal(pending.published, 1)
    for (const hub of hubs) {
      assert.equal(await auth(hub.origin), 503)
      const chat = await fetch(hub.origin + '/api/matches/demo/chat', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ text: 'Great shot!' }),
        signal: AbortSignal.timeout(2000),
      })
      assert.equal(chat.status, 503)
      assert.equal((await hub.status()).moderation?.started, 0)
      assert.equal((await c.pool.query('select id from chat_messages')).rowCount, 0)
      assert.equal(await (await fetch(hub.origin + '/api/health')).text(), '{"status":"ok"}')
      assert.equal((await fetch(hub.origin + '/api/ready')).status, 503)
      const response = await fetch(hub.origin + '/api/matches/demo/balls?since=1')
      const { balls } = ballsResponse.parse(await response.json())
      assert.deepEqual(balls, await readBallBatch(c.db, 'demo', 1, 4))
    }
    const restart = performance.now()
    await start()
    const available = performance.now()
    await eventually(healthy)
    const reconnected = performance.now()
    await c.drained(4)
    const drained = performance.now()
    for (const hub of hubs) {
      assert.equal(await auth(hub.origin), 400)
      assert.equal((await fetch(hub.origin + '/api/ready')).status, 200)
    }
    const before = await Promise.all(hubs.map((h) => h.status()))
    await c.tick()
    await c.drained(5)
    await received(c.fans, 5)
    for (const [i, hub] of hubs.entries()) {
      await eventually(async () => (await hub.status()).redisHints > before[i]!.redisHints)
      const response = await fetch(hub.origin + '/api/matches/demo/balls?since=1')
      assert.deepEqual(
        ballsResponse.parse(await response.json()).balls,
        await readBallBatch(c.db, 'demo', 1, 5),
      )
      assert.equal((await hub.status()).cache?.hits, 1)
    }
    const ledger = await readBallBatch(c.db, 'demo', 0, 5)
    const latency: number[] = []
    for (const fan of c.fans) {
      assert(completeSession(fan, 0, 5))
      assert.deepEqual(
        fan.receipts.map((r) => r.ball),
        ledger,
      )
      for (const r of fan.receipts) {
        const stamp = c.commits[r.ball.seq - 1]!
        assert(validLatency(r.at - stamp.before, r.at - stamp.ack))
        latency.push(r.at - stamp.before)
      }
    }
    const result = {
      failedAuthMs,
      peakBacklog: pending.backlog,
      backlog: (await c.progress()).backlog,
      reconnectAfterPingMs: reconnected - available,
      restartToConnectedMs: reconnected - restart,
      restartToDrainedMs: drained - restart,
      expected: 30,
      receipts: latency.length,
      upperMs: distribution(latency),
      overBudget: latency.filter((ms) => ms >= 1000).length,
    }
    console.log(JSON.stringify({ outage: result }))
    await stop()
    await eventually(async () => !(await a.status()).subscriber?.ready)
    const line = await runOne(c.db, simulated(), new AbortController().signal, undefined, 4)
    assert.equal(line.kind, 'ready')
    await eventually(async () => c.fans.every((f) => f.commentary.length === 1))
    for (const fan of c.fans) {
      assert.equal(fan.commentary[0]!.seq, 4)
      assert.equal(fan.cursor, 5)
    }
    await start()
    await eventually(healthy)
    const updated = await readBallBatch(c.db, 'demo', 3, 5)
    for (const h of hubs) {
      const response = await fetch(h.origin + '/api/matches/demo/balls?since=3')
      assert.deepEqual(ballsResponse.parse(await response.json()).balls, updated)
      const [rejoined] = await c.connect(h.origin, 3, 1, 5)
      assert.deepEqual(
        rejoined!.receipts.map((r) => r.ball),
        updated,
      )
    }
    // Lose both Redis hints and cache during an actual innings transition.
    await c.tick(125)
    await received(c.fans, 130)
    await c.drained(130)
    await stop()
    await eventually(
      async () => !(await a.status()).subscriber?.ready && !(await b.status()).subscriber?.ready,
    )
    const { runSummary } = await import('../../server/src/summary-worker.js')
    const { syntheticWorker } = await import('../ai/summary.js')
    assert.equal(await runSummary(c.db, syntheticWorker(), new AbortController().signal), 'ready')
    await eventually(async () => c.fans.every((f) => f.summaries.length === 1))
    for (const fan of c.fans) {
      assert.equal(fan.summaries[0]?.innings, 1)
      assert.equal(fan.cursor, 130)
      assert.equal(fan.errors, 0)
    }
    console.log('Reconciled a summary on both hubs without Redis')
    return result
  } finally {
    try {
      await c.close()
    } finally {
      if (running) await stop()
    }
  }
}
