import { it, expect } from 'vitest'
import { cloudflare, granite } from '../../server/src/cloudflare.js'
import { groqProvider } from '../../server/src/groq.js'
import { commentaryPrompt, compactCommentary } from '../../server/src/commentary-prompt.js'
import { invoke, prepare } from '../../server/src/inference.js'
import { commentaryCases, quality } from '../ai/cases.js'

it('validates both transports against the same 23 deliveries, never using a default selection', async () => {
  const totals = [0, 0]
  for (const name of ['groq', 'cloudflare']) {
    const lines: string[] = []
    const send: typeof fetch = async (url, init) => {
      expect(new URL(String(url)).hostname).toBe(
        name === 'groq' ? 'api.groq.com' : 'api.cloudflare.com',
      )
      expect(init?.redirect).toBe('error')
      const body = JSON.parse(String(init!.body))
      expect(body.messages.length).toBe(2)
      expect(body.model).toBe(name === 'groq' ? 'openai/gpt-oss-20b' : granite)
      expect(body.response_format.type).toBe(name === 'groq' ? 'json_schema' : 'json_object')
      return Response.json({
        model: body.model,
        usage: { prompt_tokens: 80, completion_tokens: 6 },
        choices: [{ finish_reason: 'stop', message: { content: '{"pick":"A"}' } }],
      })
    }
    const provider =
      name === 'groq'
        ? groqProvider('unused', 'openai/gpt-oss-20b', send)
        : cloudflare('a'.repeat(32), 'unused', send)
    for (const ball of commentaryCases()) {
      const { prompt, validate } = compactCommentary(ball, name === 'groq' ? 128 : 16)
      expect(prepare(provider, prompt).reserved).toBeLessThanOrEqual(1200)
      const legacy = commentaryPrompt(ball)
      if (ball.seq === 2) expect(prompt.data).toContain('takes strike')
      const options = JSON.parse(prompt.data)
      expect(() => validate({ pick: 'Z' })).toThrow()
      expect(() => validate({ pick: 'A', commentary: 'century' })).toThrow()
      for (const [pick, commentary] of Object.entries(options))
        expect(validate({ pick })).toBe(legacy.validate({ commentary }))
      const response = await invoke(
        prepare(provider, prompt),
        new AbortController().signal,
        validate,
      )
      expect(response.metrics).toMatchObject({ outcome: 'ok', inputTokens: 80, outputTokens: 6 })
      if (response.result.ok) lines.push(response.result.value)
      totals[0]! += Buffer.byteLength(legacy.prompt.system + legacy.prompt.data)
      totals[1]! += Buffer.byteLength(prompt.system + prompt.data)
    }
    expect(lines.length).toBe(23)
    console.info({ name, synthetic: quality(lines) })
  }
  console.info({ legacyBytes: totals[0]! / 2, compactBytes: totals[1]! / 2 })
  expect(totals[1]!).toBeLessThan(totals[0]!)
})
it('refuses alternate hosts, unrelated tasks, rate limits and malformed choices', async () => {
  expect(() => cloudflare('../other', 'unused')).toThrow()
  const { prompt, validate } = compactCommentary(commentaryCases()[0]!)
  for (const code of [200, 429, 401, 500]) {
    const provider = cloudflare(
      'a'.repeat(32),
      'unused',
      async () => new Response('{}', { status: code, headers: { 'retry-after': '120' } }),
    )
    const response = await invoke(prepare(provider, prompt), new AbortController().signal, validate)
    expect(response.metrics.outcome).toBe(
      (
        { 200: 'invalid', 429: 'rate', 401: 'credentials', 500: 'server' } as Record<number, string>
      )[code],
    )
    if (code === 429) expect(response.waitMs).toBeGreaterThanOrEqual(120000)
  }
})
