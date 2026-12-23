import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CheckpointError } from '../../server/src/checkpoint.js'
import { runSimulator } from '../../server/src/simulator.js'

function committed(seq: number) {
  return { kind: 'committed' as const, seq, at: new Date(), delayMs: 0, waitMs: 2500 }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('accounts for transaction time and drains an in-flight commit before shutdown', async () => {
  const stop = new AbortController()
  let seq = 0
  const advance = vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300))
    return committed(++seq)
  })
  const run = runSimulator(advance, stop.signal)
  await vi.advanceTimersByTimeAsync(2499)
  expect(advance).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(advance).toHaveBeenCalledTimes(2)
  stop.abort()
  expect(seq).toBe(1)
  await vi.advanceTimersByTimeAsync(300)
  await run
  expect(seq).toBe(2)
  expect(vi.getTimerCount()).toBe(0)
  expect(console.log).toHaveBeenLastCalledWith(expect.stringContaining('"latestSeq":2'))
})

it('never starts another attempt while the previous transaction is slow', async () => {
  const stop = new AbortController()
  const advance = vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 6000))
    return committed(1)
  })
  const run = runSimulator(advance, stop.signal)
  await vi.advanceTimersByTimeAsync(6000)
  expect(advance).toHaveBeenCalledTimes(1)
  stop.abort()
  await run
})

it('interrupts sleep immediately and honours the remaining database wait on restart', async () => {
  const first = new AbortController()
  const run = runSimulator(async () => committed(41), first.signal)
  await vi.advanceTimersByTimeAsync(800)
  first.abort()
  await run
  expect(vi.getTimerCount()).toBe(0)
  const second = new AbortController()
  const advance = vi.fn(async () => committed(42))
  const restarted = runSimulator(async () => {
    if (performance.now() < 2500) return { kind: 'waiting', waitMs: 1700 }
    return advance()
  }, second.signal)
  await vi.advanceTimersByTimeAsync(1699)
  expect(advance).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(advance).toHaveBeenCalledTimes(1)
  second.abort()
  await restarted
  expect(console.log).toHaveBeenLastCalledWith(expect.stringContaining('"latestSeq":42'))
})

it('bounds retries, redacts failures and reports delayed recovery', async () => {
  const stop = new AbortController()
  const calls: number[] = []
  const run = runSimulator(async () => {
    calls.push(performance.now())
    if (calls.length < 7)
      throw Object.assign(new Error('private diagnostic'), { code: 'ECONNREFUSED' })
    return { ...committed(8), delayMs: 4000 }
  }, stop.signal)
  await vi.advanceTimersByTimeAsync(8750)
  stop.abort()
  await run
  expect(calls).toEqual([0, 250, 750, 1750, 3750, 6250, 8750])
  const log = vi.mocked(console.log).mock.calls.flat().join()
  expect(log).toContain('database-unavailable')
  expect(log).not.toContain('private diagnostic')
  expect(log).toContain('delayed')
  expect(log).toContain('recovered')
})

it('reports corrupt checkpoints distinctly without logging the exception', async () => {
  const stop = new AbortController()
  const run = runSimulator(async () => {
    throw new CheckpointError()
  }, stop.signal)
  await vi.advanceTimersByTimeAsync(1)
  stop.abort()
  await run
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining('invalid-checkpoint'))
})
