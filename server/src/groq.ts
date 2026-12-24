import { z } from 'zod'
import { policy, type Classify } from './moderation.js'

const completion = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.literal('stop'),
        message: z.object({ content: z.string(), refusal: z.null().optional() }),
      }),
    )
    .length(1),
})
const maxBytes = 16 * 1024

async function readResponse(response: Response, signal: AbortSignal) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel()
    throw new Error('Moderation unavailable')
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let body = ''
  try {
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxBytes) throw new Error('Oversized completion')
      body += decoder.decode(value, { stream: true })
    }
    const data = completion.parse(JSON.parse(body + decoder.decode()))
    return JSON.parse(data.choices[0]!.message.content) as unknown
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export function groq(apiKey: string, model: string, send: typeof fetch = fetch): Classify {
  return async (text, signal) => {
    const response = await send('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: policy },
          { role: 'user', content: text },
        ],
        reasoning_effort: 'low',
        max_completion_tokens: 512,
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'chat_moderation',
            strict: true,
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['decision'],
              properties: { decision: { type: 'string', enum: ['allow', 'block'] } },
            },
          },
        },
      }),
    })
    return readResponse(response, signal)
  }
}

export function configuredGroq(env: NodeJS.ProcessEnv) {
  if (!env.CHAT_MODERATION_PROVIDER || env.CHAT_MODERATION_PROVIDER === 'off') return
  const key = env.GROQ_API_KEY?.trim()
  const model = env.CHAT_MODERATION_MODEL?.trim() || 'openai/gpt-oss-20b'
  if (env.CHAT_MODERATION_PROVIDER !== 'groq' || !key || !/^[a-zA-Z0-9./_-]{1,100}$/.test(model))
    return
  return groq(key, model)
}
