import { expect, it } from 'vitest'
import { completeSession, validLatency } from '../realtime/session.js'

function trace(sequences: number[], replay: number[] = []) {
  return {
    receipts: sequences.map((seq, i) => ({
      ball: { seq },
      replay: replay.includes(seq),
      at: i + 1,
    })),
    cursor: sequences.at(-1) ?? 245,
    cursors: replay.length ? [245, 247] : [245],
    errors: 0,
    unexpectedCloses: 0,
  }
}
const all = [246, 247, 248, 249, 250]
const gap = [{ since: 247, through: 249 }]

it('accepts all consecutive receipts across the full live session', () => {
  expect(completeSession(trace(all), 245, 250)).toBe(true)
})

it.each([
  ['wrong first', [245, 247, 248, 249, 250]],
  ['missing middle', [246, 247, 249, 250]],
  ['missing tail', [246, 247, 248, 249]],
  ['duplicate', [246, 246, 247, 248, 249, 250]],
  ['reversed neighbors', [247, 246, 248, 249, 250]],
  ['cross-phase inversion', [246, 248, 247, 249, 250]],
  ['cross-phase duplicate', [246, 247, 247, 248, 249, 250]],
  ['duplicate hiding loss', [246, 247, 247, 249, 250]],
] as const)('rejects %s', (_, seqs) => {
  expect(completeSession(trace([...seqs]), 245, 250)).toBe(false)
})

it('requires replay of the precise gap before new live traffic', () => {
  expect(completeSession(trace(all, [248, 249]), 245, 250, gap)).toBe(true)
  expect(completeSession(trace(all, [248]), 245, 250, gap)).toBe(false)
  expect(completeSession(trace(all, [248, 249, 250]), 245, 250, gap)).toBe(false)
  expect(completeSession(trace([246, 247, 247, 248, 249, 250], [248, 249]), 245, 250, gap)).toBe(
    false,
  )
})

it('rejects reconnect from a different cursor even with an apparently complete ledger', () => {
  const fan = trace(all, [248, 249])
  fan.cursors[1] = 246
  expect(completeSession(fan, 245, 250, gap)).toBe(false)
})

it.each(['errors', 'unexpectedCloses'] as const)('fails on client %s', (field) => {
  const fan = trace(all)
  fan[field]++
  expect(completeSession(fan, 245, 250)).toBe(false)
})

it('requires every client to apply the final receipt', () => {
  expect(completeSession({ ...trace(all), cursor: 249 }, 245, 250)).toBe(false)
})

it.each([
  [NaN, 0],
  [10, NaN],
  [Infinity, 1],
  [1, -Infinity],
  [-1, -2],
  [3, 4],
  [1000, 990],
])('rejects an invalid or late latency bracket (%s, %s)', (upper, lower) => {
  expect(validLatency(upper, lower)).toBe(false)
})

it('allows receipt before the observed acknowledgement', () => {
  expect(validLatency(10, -1)).toBe(true)
})
