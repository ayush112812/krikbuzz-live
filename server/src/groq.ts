import { serverKey } from './activation.js'
import { z } from 'zod'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { decision, policy, type Classify } from './moderation.js'
import {
  account,
  invoke,
  limits,
  logCall,
  prepare,
  ProviderError,
  reserve,
  type Prompt,
  type Provider,
} from './inference.js'
import { matchTransaction } from './transaction.js'

const tokens = z.int().nonnegative().max(1_000_000)
const responseModel = z.object({ model: z.string().optional() })
const countsSchema = z.object({
  usage: z.object({ prompt_tokens: tokens, completion_tokens: tokens }).optional(),
})
const completion = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string(),
        message: z.object({ content: z.string().nullish(), refusal: z.string().nullish() }),
      }),
    )
    .length(1),
})
const maxBytes = 16 * 1024
const models = ['openai/gpt-oss-20b', 'openai/gpt-oss-120b']

function reset(value: string | null) {
  if (!value) return 0
  const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/.exec(value)
  return parts
    ? ((Number(parts[1] ?? 0) * 60 + Number(parts[2] ?? 0)) * 60 + Number(parts[3] ?? 0)) * 1000
    : 0
}

function cooldown(response: Response) {
  const h = response.headers
  const after = h.get('retry-after')
  const retry =
    after && /^\d+(\.\d+)?$/.test(after)
      ? Number(after) * 1000
      : Math.max(0, (Date.parse(after ?? '') || 0) - Date.now())
  let wait = Math.max(retry, response.status === 429 ? 60000 : 0)
  for (const unit of ['requests', 'tokens']) {
    if (h.get('x-ratelimit-remaining-' + unit) === '0')
      wait = Math.max(wait, 60000, reset(h.get('x-ratelimit-reset-' + unit)))
  }
  // An unusably long provider delay requires review. Never shorten it and retry early.
  if (wait > 365 * 86400000) throw new ProviderError('configuration')
  return Math.ceil(wait)
}

async function readBody(response: Response, signal: AbortSignal, waitMs: number) {
  const { body } = response
  if (!body) throw new ProviderError('invalid', waitMs, undefined, 'incomplete')
  if (Number(response.headers.get('content-length')) > maxBytes) {
    void body.cancel().catch(() => {})
    throw new ProviderError('invalid', waitMs, undefined, 'oversized')
  }
  const reader = body.getReader()
  const cancel = () => {
    void reader.cancel().catch(() => {})
  }
  signal.addEventListener('abort', cancel, { once: true })
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let text = ''
  try {
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read().catch(() => {
        throw new ProviderError('network', waitMs)
      })
      signal.throwIfAborted()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxBytes) throw new ProviderError('invalid', waitMs, undefined, 'oversized')
      text += decoder.decode(value, { stream: true })
    }
    return JSON.parse(text + decoder.decode()) as unknown
  } catch (error) {
    if (error instanceof ProviderError) throw error
    throw new ProviderError('invalid', waitMs, undefined, 'malformed_json')
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
  }
}

// Only this exact pair identifies failed generation on a 400. Never copy a
// provider message, diagnostic payload or free-form error code into logs.
const failedGeneration = z.object({
  error: z.object({
    type: z.literal('invalid_request_error'),
    code: z.literal('json_validate_failed'),
  }),
})
export async function readResponse(response: Response, signal: AbortSignal, model: string) {
  const { status } = response
  const waitMs = cooldown(response)
  // Granite shares this envelope reader. Groq error codes have no authority
  // to relax a different provider's configuration stop.
  if (!response.ok && !(status === 400 && models.includes(model)) && status !== 422) {
    void response.body?.cancel().catch(() => {})
    if (status === 429) throw new ProviderError('rate', waitMs)
    if (status === 401 || status === 403) throw new ProviderError('credentials', waitMs)
    if (status >= 500 || status === 408) throw new ProviderError('server', waitMs)
    if (status >= 400) throw new ProviderError('configuration', waitMs)
    throw new ProviderError('invalid', waitMs)
  }
  let raw: unknown
  try {
    raw = await readBody(response, signal, waitMs)
  } catch (error) {
    if (status === 400) throw new ProviderError('configuration', waitMs, undefined, 'bad_request')
    throw error
  }
  // A corrupt usage field must never hide a conflicting response model.
  const identity = responseModel.safeParse(raw)
  const data = countsSchema.safeParse(raw)
  const counts = data.success && data.data.usage
  const usage = counts
    ? { inputTokens: counts.prompt_tokens, outputTokens: counts.completion_tokens }
    : undefined
  if (identity.success && identity.data.model !== undefined && identity.data.model !== model)
    throw new ProviderError('configuration', waitMs, usage, 'model_mismatch')
  if (status === 400) {
    if (identity.success && failedGeneration.safeParse(raw).success)
      throw new ProviderError('invalid', waitMs, usage, 'json_validation')
    throw new ProviderError('configuration', waitMs, usage, 'bad_request')
  }
  if (status === 422) throw new ProviderError('invalid', waitMs, usage, 'unprocessable')
  const parsed = completion.safeParse(raw)
  if (!identity.success || !data.success || !parsed.success)
    throw new ProviderError('invalid', waitMs, usage, 'incomplete')
  const { finish_reason, message } = parsed.data.choices[0]!
  if (finish_reason === 'length') throw new ProviderError('invalid', waitMs, usage, 'length')
  if (message.refusal != null || finish_reason === 'content_filter')
    throw new ProviderError('invalid', waitMs, usage, 'refusal')
  if (finish_reason !== 'stop' || !message.content)
    throw new ProviderError('invalid', waitMs, usage, 'incomplete')
  try {
    const value: unknown = JSON.parse(message.content)
    return { value, waitMs, ...(usage && { usage }) }
  } catch {
    throw new ProviderError('invalid', waitMs, usage, 'malformed_json')
  }
}

export function groqProvider(apiKey: string, model: string, send: typeof fetch = fetch): Provider {
  return {
    name: 'groq',
    model,
    prepare(prompt) {
      const { feature, system, data, maxTokens } = prompt
      const body = JSON.stringify({
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: data },
        ],
        reasoning_effort: 'low',
        max_completion_tokens: maxTokens,
        response_format: {
          type: 'json_schema',
          json_schema: {
            name:
              feature === 'summary'
                ? 'innings_summary'
                : feature === 'ask'
                  ? 'match_plan'
                  : feature === 'moderation'
                    ? 'chat_moderation'
                    : 'ball_commentary',
            strict: true,
            schema:
              'schema' in prompt
                ? prompt.schema
                : {
                    type: 'object',
                    additionalProperties: false,
                    required: [prompt.field],
                    properties: {
                      [prompt.field]: {
                        type: 'string',
                        ...(prompt.choices && { enum: prompt.choices }),
                      },
                    },
                  },
          },
        },
      })
      return {
        reserved: Buffer.byteLength(body) + 256 + maxTokens,
        async send(signal) {
          const response = await send('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            redirect: 'error',
            signal,
            headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json' },
            body,
          })
          return readResponse(response, signal, model)
        },
      }
    },
  }
}

export function selectedGroq(env: NodeJS.ProcessEnv, model: string | undefined) {
  const key = serverKey(env, 'GROQ_API_KEY')
  if (key && model && models.includes(model)) return groqProvider(key, model)
}

export function moderationPrompt(text: string) {
  return {
    feature: 'moderation',
    system: policy,
    data: text,
    field: 'decision',
    choices: ['allow', 'block'],
    maxTokens: 512,
  } satisfies Prompt
}

// Raw adapter for isolated transport tests. Runtime calls must reserve first.
export function groq(apiKey: string, model: string, send: typeof fetch = fetch): Classify {
  const provider = groqProvider(apiKey, model, send)
  return async (text, signal) => (await provider.prepare(moderationPrompt(text)).send(signal)).value
}

export function meteredModeration(
  db: NodePgDatabase,
  provider: Provider,
  env: NodeJS.ProcessEnv,
): Classify {
  const budget = limits(env, provider.model, provider.name)
  return async (text, signal) => {
    signal.throwIfAborted()
    const call = prepare(provider, moderationPrompt(text))
    if (await matchTransaction(db, (tx) => reserve(tx, call, budget)))
      throw new Error('Moderation unavailable')
    const response = await invoke(call, signal, (x) => decision.parse(x))
    await account(db, call, response)
    logCall(call, response)
    if (!response.result.ok) throw response.result.error
    return response.result.value
  }
}

export function configuredGroq(env: NodeJS.ProcessEnv, db?: NodePgDatabase) {
  if (env.CHAT_MODERATION_PROVIDER !== 'groq' || !db) return
  const provider = selectedGroq(env, env.CHAT_MODERATION_MODEL?.trim() || 'openai/gpt-oss-20b')
  if (provider) return meteredModeration(db, provider, env)
  if (env.NODE_ENV === 'production') throw new Error('Invalid moderation configuration')
}
