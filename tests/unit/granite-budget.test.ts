import { it, expect, vi } from 'vitest'
import { boundedGranite, neurons } from '../ai/granite-budget.js'
import { granite } from '../../server/src/cloudflare.js'
import { invoke, prepare, ProviderError, type Provider } from '../../server/src/inference.js'
import { compactCommentary } from '../../server/src/commentary-prompt.js'
import { commentaryCases } from '../ai/cases.js'

const { prompt, validate } = compactCommentary(commentaryCases()[0]!, 16)
const success = { value: { pick: 'A' }, usage: { inputTokens: 74, outputTokens: 6 } }
const gate = (send: ReturnType<Provider['prepare']>['send'], reserved = 800) =>
  boundedGranite({ name: 'cloudflare', model: granite, prepare: () => ({ reserved, send }) })
const signal = new AbortController().signal

it('never starts a 121st transport with a race at the limit', async () => {
  const send = vi.fn(async () => success)
  const run = gate(send)
  const wave = (n: number) =>
    Promise.allSettled(Array.from({ length: n }, () => run.provider.prepare(prompt).send(signal)))
  for (let i = 0; i < 5; i++) await wave(22)
  const last = await wave(40)
  expect(last.filter((x) => x.status === 'fulfilled')).toHaveLength(10)
  expect(send).toHaveBeenCalledTimes(120)
  expect(run.report()).toMatchObject({
    attempts: 120,
    input: 8880,
    output: 720,
    unknown: 0,
    stopped: 'limit',
  })
  expect(run.report().estimatedKnownNeurons).toBeCloseTo(21.00672, 4)
  expect(neurons(74, 6) * 38016).toBeCloseTo(6655, 0)
})

it('holds the full reservation across concurrent requests and rejects reuse', async () => {
  const send = vi.fn(async () => success)
  const run = gate(send, 1000)
  await Promise.allSettled(
    Array.from({ length: 50 }, () => run.provider.prepare(prompt).send(signal)),
  )
  expect(send).toHaveBeenCalledTimes(32)
  const next = gate(send)
  const call = next.provider.prepare(prompt)
  await call.send(signal)
  await expect(call.send(signal)).rejects.toThrow()
  expect(next.report().attempts).toBe(1)
  expect(() => next.provider.prepare({ ...prompt, maxTokens: 17 })).toThrow()
})

it('stops on the neuron ceiling even with attempts and tokens remaining', async () => {
  const send = vi.fn(async () => ({
    value: success.value,
    usage: { inputTokens: 248, outputTokens: 16 },
  }))
  const run = gate(send, 400)
  for (let i = 0; i < 109; i++) await run.provider.prepare(prompt).send(signal)
  await expect(run.provider.prepare(prompt).send(signal)).rejects.toThrow()
  expect(send).toHaveBeenCalledTimes(109)
  expect(run.report().estimatedKnownNeurons).toBeLessThan(60)
  expect(run.report().estimatedKnownNeurons + neurons(384, 16)).toBeGreaterThan(60)
  expect(run.report().stopped).toBe('limit')
})

it.each(['missing', 'zero', 'malformed', 'rate', 'timeout', 'interrupted'] as const)(
  'accounts and stops for %s',
  async (mode) => {
    const stop = new AbortController()
    const send = vi.fn(async () => {
      if (mode === 'rate') throw new ProviderError('rate', 120000)
      if (mode === 'missing') return { value: success.value }
      if (mode === 'zero')
        return { value: success.value, usage: { inputTokens: 0, outputTokens: 0 } }
      if (mode === 'malformed') throw new ProviderError('invalid', 0, success.usage)
      stop.abort(mode === 'timeout' ? new DOMException('deadline', 'TimeoutError') : new Error())
      throw stop.signal.reason
    })
    const run = gate(send)
    const r = await invoke(prepare(run.provider, prompt), stop.signal, validate)
    expect(r.result.ok).toBe(false)
    if (mode === 'rate') expect(r.waitMs).toBe(120000)
    await expect(run.provider.prepare(prompt).send(signal)).rejects.toThrow()
    expect(send).toHaveBeenCalledTimes(1)
    expect(run.report()).toMatchObject({
      attempts: 1,
      unknown: mode === 'malformed' ? 0 : 1,
      reservedUnknownTokens: mode === 'malformed' ? 0 : 800,
    })
  },
)
