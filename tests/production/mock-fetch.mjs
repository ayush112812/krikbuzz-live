// Mounted only on private rehearsal networks. Never forward authentication.
const send = globalThis.fetch
globalThis.fetch = (input, init) => {
  const url = new URL(String(input))
  if (url.hostname === '127.0.0.1') return send(input, init)
  if (!['api.groq.com', 'api.cloudflare.com'].includes(url.hostname))
    throw new Error('Unexpected host')
  if (!init.headers.authorization?.startsWith('Bearer test-only-'))
    throw new Error('Unexpected credential')
  return send('http://provider:8080/', { ...init, headers: { 'content-type': 'application/json' } })
}
