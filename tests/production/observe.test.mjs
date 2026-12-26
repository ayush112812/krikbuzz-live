import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compare, latencyBounds, distribution } from './observe.mjs'

const samples = [
  { send: 0, remote: 6015, receive: 30 },
  { send: 4000, remote: 10015, receive: 4030 },
]
test('asymmetric paths and a six-second clock difference bracket creation latency', () => {
  const { lower, upper } = latencyBounds(samples, 2000, 7950)
  assert(lower < 50 && upper > 50 && lower > 20 && upper < 80)
  assert.equal(latencyBounds(samples.slice(1), 2000, 7950), null)
  assert.equal(
    latencyBounds([...samples, { send: 20000, receive: 20030, remote: 26015 }], 19050, 25000),
    null,
  )
  assert.equal(latencyBounds([samples[0], { ...samples[1], remote: 11015 }], 2000, 7950), null)
  assert.equal(latencyBounds(samples, 2000, 8190), null)
  assert.deepEqual(distribution([5, 4, 6, 3]), { min: 3, median: 4.5, p95: 6, p99: 6, max: 6 })
})

const ball = (seq, ms) => ({
  seq,
  matchId: 'demo',
  createdAt: new Date(ms).toISOString(),
  runsBat: 1,
  commentaryStatus: 'ready',
  commentary: 'One.',
})
const a = ball(1, 7000),
  b = ball(2, 10000),
  c = ball(3, 13001)
const receipt = (ball, live = true) => ({ ball, at: 2000, live })
test('compare every socket to HTTP including the missing tail, duplicates, inversions and exact thresholds', () => {
  const viewers = [
    {
      receipts: [
        receipt({ ...a, commentary: null, commentaryStatus: 'pending' }),
        receipt(b, false),
        receipt(a),
      ],
    },
    { receipts: [receipt({ ...a, runsBat: 2 }), receipt({ ...b, commentary: 'Wrong.' })] },
  ]
  const s = compare(viewers, [a, b, c], samples)
  assert.equal(s.received, 5)
  assert.equal(s.expected, 6)
  assert.equal(s.missing, 2)
  assert.equal(s.duplicates, 1)
  assert.equal(s.inversions, 1)
  assert.equal(s.mismatches, 2)
  assert.equal(s.replayed, 1)
  assert.equal(s.over3000, 1)
  assert.equal(s.upperAtLeast1000, 3)
  assert.equal(s.uncertain, 1)
  assert.throws(() => compare(viewers, [a, c], samples))
})
test('the HTTP reference and each receipt are required even when all clients agree', () => {
  const history = Array.from({ length: 120 }, (_, i) => ball(i + 1, 7000 + i * 2500))
  const clock = Array.from({ length: 80 }, (_, i) => ({
    send: i * 4000,
    receive: i * 4000 + 30,
    remote: i * 4000 + 6015,
  }))
  const v = Array.from({ length: 50 }, () => ({
    receipts: history.map((b, i) => ({ ball: b, live: true, at: 1050 + i * 2500 })),
  }))
  const s = compare(v, history, clock)
  assert.equal(s.expected, 6000)
  assert.equal(s.received, 6000)
  assert.equal(s.uncertain + s.missing + s.mismatches + s.over3000 + s.upperAtLeast1000, 0)
  assert.equal(compare(v, history, []).uncertain, 6000)
  assert.equal(
    compare(
      v.map((x) => ({ receipts: x.receipts.slice(0, -1) })),
      history,
      clock,
    ).missing,
    50,
  )
})
