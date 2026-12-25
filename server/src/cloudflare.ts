import { readResponse } from './groq.js'
import type { Provider } from './inference.js'

export const granite = '@cf/ibm-granite/granite-4.0-h-micro'

// Workers AI's OpenAI-compatible endpoint. No gateway, model fallback,
// redirects, user-controlled host, or forwarding of account data to Groq.
export function cloudflare(account: string, key: string, send: typeof fetch = fetch): Provider {
  if (!/^[0-9a-f]{32}$/.test(account) || !key.trim())
    throw new Error('Invalid Workers AI configuration')
  const url = 'https://api.cloudflare.com/client/v4/accounts/' + account + '/ai/v1/chat/completions'
  return {
    name: 'cloudflare',
    model: granite,
    prepare(prompt) {
      if (prompt.feature !== 'commentary' || prompt.field !== 'pick')
        throw new Error('Expected a bounded commentary selection')
      const body = JSON.stringify({
        model: granite,
        messages: [
          { role: 'system', content: prompt.system },
          { role: 'user', content: prompt.data },
        ],
        max_tokens: prompt.maxTokens,
        response_format: { type: 'json_object' },
      })
      return {
        reserved: Buffer.byteLength(body) + 256 + prompt.maxTokens,
        async send(signal) {
          const response = await send(url, {
            method: 'POST',
            redirect: 'error',
            signal,
            headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
            body,
          })
          return readResponse(response, signal, granite)
        },
      }
    },
  }
}
