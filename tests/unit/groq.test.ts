import { cloudflare } from '../../server/src/cloudflare.js'
import { expect, it, vi } from 'vitest'
import { groqProvider, moderationPrompt } from '../../server/src/groq.js'
import { invoke, logCall, prepare } from '../../server/src/inference.js'
import { decision } from '../../server/src/moderation.js'

const model = 'openai/gpt-oss-20b'
const usage = { prompt_tokens: 377, completion_tokens: 384 }
const code = {
  code: 'json_validate_failed',
  type: 'invalid_request_error',
  failed_generation: 'secret',
}
function choice(content: string, finish_reason = 'stop', refusal: string | null = null) {
  return { usage, choices: [{ finish_reason, message: { content, refusal } }] }
}
it('only exempts verified generation errors and emits fixed labels even on corrupt input', async () => {
  const cases: [Response, string, string?, number?][] = [
    [Response.json({ error: code, usage }, { status: 400 }), 'invalid', 'json_validation', 384],
    [
      Response.json({ error: { ...code, type: 'other' } }, { status: 400 }),
      'configuration',
      'bad_request',
    ],
    [
      Response.json({ error: { ...code, code: 'unsupported_parameter' } }, { status: 400 }),
      'configuration',
      'bad_request',
    ],
    [
      Response.json({ error: { ...code, code: 'invalid_schema' } }, { status: 400 }),
      'configuration',
      'bad_request',
    ],
    [new Response('secret json_validate_failed', { status: 400 }), 'configuration', 'bad_request'],
    [new Response('secret'.repeat(3000), { status: 400 }), 'configuration', 'bad_request'],
    [Response.json({ model: 'secret', usage }), 'configuration', 'model_mismatch', 384],
    [
      Response.json({ model: 'other', usage: {}, error: code }, { status: 400 }),
      'configuration',
      'model_mismatch',
    ],
    [
      Response.json({ model: 20, usage, error: code }, { status: 400 }),
      'configuration',
      'bad_request',
      384,
    ],
    [
      Response.json({ model, usage: {}, error: code }, { status: 400 }),
      'invalid',
      'json_validation',
    ],
    [Response.json(choice('secret', 'length')), 'invalid', 'length', 384],
    [Response.json(choice('secret', 'stop', 'secret')), 'invalid', 'refusal', 384],
    [Response.json(choice('secret', 'partial')), 'invalid', 'incomplete', 384],
    [Response.json(choice('{"decision":')), 'invalid', 'malformed_json', 384],
    [Response.json(choice('{"decision":"secret"}')), 'invalid', 'semantic', 384],
    [new Response('secret'.repeat(3000)), 'invalid', 'oversized'],
    [
      new Response(
        new ReadableStream({
          start(c) {
            c.error(new Error('secret'))
          },
        }),
      ),
      'network',
    ],
    [Response.json({ error: code }, { status: 422 }), 'invalid', 'unprocessable'],
    [Response.json({ error: code }, { status: 408 }), 'server'],
    [Response.json({ error: code }, { status: 503 }), 'server'],
    [Response.json({ error: code }, { status: 403 }), 'credentials'],
    [Response.json({ error: code }, { status: 401 }), 'credentials'],
    [Response.json({ error: code }, { status: 429, headers: { 'Retry-After': '123' } }), 'rate'],
  ]
  const log = vi.spyOn(console, 'info').mockImplementation(() => {})
  try {
    for (const [response, outcome, diagnostic, tokens] of cases) {
      const call = prepare(
        groqProvider('secret', model, async () => response),
        moderationPrompt('secret'),
      )
      const result = await invoke(call, new AbortController().signal, (x) => decision.parse(x))
      expect(result.metrics.outcome).toBe(outcome)
      expect(result.metrics.outputTokens).toBe(tokens)
      expect(!result.result.ok && result.result.error.diagnostic).toBe(diagnostic)
      if (outcome === 'rate') expect(result.waitMs).toBe(123000)
      logCall(call, result)
      expect(JSON.stringify(result)).not.toContain('secret')
    }
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret')
  } finally {
    log.mockRestore()
  }
})
it('keeps the provider delay when an incomplete stream times out or is cancelled', async () => {
  for (const [name, outcome] of [
    ['TimeoutError', 'timeout'],
    ['AbortError', 'cancelled'],
  ] as const) {
    const controller = new AbortController()
    const call = prepare(
      groqProvider(
        'unused',
        model,
        async () => new Response(new ReadableStream(), { headers: { 'Retry-After': '65' } }),
      ),
      moderationPrompt('test'),
    )
    const pending = invoke(call, controller.signal, (x) => x)
    setTimeout(() => controller.abort(new DOMException('secret', name)), 5)
    expect(await pending).toMatchObject({ waitMs: 65000, metrics: { outcome } })
  }
})
it('does not interpret a Groq 400 code on the separate Granite transport', async () => {
  const adapter = cloudflare('a'.repeat(32), 'fixture', async () =>
    Response.json({ error: code }, { status: 400 }),
  )
  const call = adapter.prepare({
    feature: 'commentary',
    field: 'pick',
    data: '{}',
    maxTokens: 16,
    system: 'fixture',
  })
  await expect(call.send(new AbortController().signal)).rejects.toMatchObject({
    kind: 'configuration',
    permanent: true,
  })
})
