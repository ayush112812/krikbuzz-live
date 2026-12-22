// Node 24. This checks one demo client's delivery sequence across a disconnect.
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'

async function run() {
  const origin = new URL(process.argv[2] ?? 'http://127.0.0.1:3000')
  if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password)
    throw new Error('Use a plain http or https URL without credentials.')
  async function get(path) {
    const response = await fetch(new URL(path, origin), {
      signal: AbortSignal.timeout(8000), cache: 'no-store', redirect: 'error'
    })
    assert.equal(response.status, 200, path + ' returned HTTP ' + response.status)
    return response.json()
  }
  const valid = (seq) => Number.isSafeInteger(seq) && seq >= 0
  async function watermark() {
    const {matches} = await get('/api/matches')
    assert.ok(Array.isArray(matches), 'Expected the project snapshot format {matches: [...]}')
    const demo = matches.find(m => m.id === 'demo')
    assert.ok(valid(demo?.latestSeq), 'Missing demo.latestSeq')
    return demo.latestSeq
  }
  // Compare the immutable delivery, allowing commentary to arrive between reads.
  function facts(ball) {
    assert.equal(ball.matchId, 'demo', 'Wrong match ID')
    assert.ok(valid(ball.totalRuns), 'Invalid delivery total')
    const keys = ['seq', 'matchId', 'gameId', 'innings', 'over', 'overs', 'isLegal',
      'batter', 'nonStriker', 'bowler', 'runsBat', 'extrasType', 'extrasRuns',
      'totalRuns', 'completedRuns', 'isWicket', 'wicketType', 'eventLabel', 'score']
    return Object.fromEntries(keys.map(k => [k, ball[k]]))
  }
  function receive(since, count) {
    const url = new URL('/ws?matchId=demo&since=' + since, origin)
    url.protocol = origin.protocol === 'https:' ? 'wss:' : 'ws:'
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url)
      const seen = []
      let done = false
      const timeout = setTimeout(() => finish(new Error('Timed out waiting for ' + count + ' deliveries')), 15000)
      function finish(error) {
        if (done) return
        done = true
        clearTimeout(timeout)
        ws.close()
        if (error) reject(error)
        else resolve(seen)
      }
      ws.addEventListener('error', () => finish(new Error('WebSocket connection failed')))
      ws.addEventListener('close', () => finish(new Error('WebSocket closed before expected deliveries')))
      ws.addEventListener('message', event => {
        if (done) return
        try {
          const msg = JSON.parse(event.data)
          if (msg.type !== 'ball') return
          assert.ok(valid(msg.seq), 'Invalid WebSocket sequence')
          assert.equal(msg.seq, since + seen.length + 1, 'WebSocket gap, duplicate or reordering')
          seen.push(facts(msg))
          if (seen.length === count) finish()
        } catch (error) { finish(error) }
      })
    })
  }

  assert.deepEqual(await get('/api/health'), {status: 'ok'})
  const live = await receive(await watermark(), 2)
  const cursor = live.at(-1).seq
  console.log('Live sequences', live.map(b => b.seq), 'Disconnecting for seven seconds…')
  await sleep(7000)
  // Capture a lower bound BEFORE requesting the range. More deliveries may
  // commit in between, so a longer contiguous response is also legitimate.
  const through = await watermark()
  assert.ok(through >= cursor + 2, 'Expected at least two new committed balls while offline')
  const {balls} = await get('/api/matches/demo/balls?since=' + cursor)
  assert.ok(Array.isArray(balls), 'Expected a balls array')
  const missed = balls.map((b, i) => {
    assert.equal(b.seq, cursor + i + 1, 'HTTP replay has a gap, duplicate or ordering error')
    return facts(b)
  })
  assert.ok(balls.length >= through - cursor, 'HTTP replay omitted the committed tail')
  const replay = await receive(cursor, missed.length + 1)
  for (let i = 0; i < missed.length; i++) {
    assert.deepEqual(replay[i], missed[i], 'Delivery facts differ at sequence ' + missed[i].seq)
  }
  console.log('PASS. Replay agreed through', missed.at(-1).seq, 'and the next sequence was', replay.at(-1).seq)
  console.log('One client only. Run the separate 50-client latency benchmark before submission.')
}

run().catch(error => { console.error('FAIL.', error.message); process.exitCode = 1 })
