import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp } from '../../server/src/app.js'

const check = vi.fn<() => Promise<void>>()
const close = vi.fn<() => Promise<void>>()
let app: ReturnType<typeof createApp>
beforeEach(() => {
  check.mockReset()
  close.mockReset()
  app = createApp({ check, close }, false)
})

afterEach(async () => {
  await app.close()
  expect(close).toHaveBeenCalledTimes(1)
})

it('initializes without storage and returns the exact health body over HTTP', async () => {
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const response = await fetch(origin + '/api/health')
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toContain('application/json')
  expect(await response.text()).toBe('{"status":"ok"}')
  expect(check).not.toHaveBeenCalled()
})

it('uses only the immediate client of the configured proxy for request.ip', async () => {
  const behind = createApp(
    { check, close: async () => {} },
    false,
    undefined,
    undefined,
    undefined,
    '172.30.239.2',
  )
  try {
    const forwarded = async (server: typeof app, remoteAddress: string) => {
      server.get('/peer', (request) => request.ip)
      return (
        await server.inject({
          url: '/peer',
          remoteAddress,
          headers: { 'x-forwarded-for': '192.0.2.1, 192.0.2.2' },
        })
      ).body
    }
    expect(await forwarded(app, '127.0.0.1')).toBe('127.0.0.1')
    expect(await forwarded(behind, '172.30.239.2')).toBe('192.0.2.2')
    expect(
      (
        await behind.inject({
          url: '/peer',
          remoteAddress: '172.30.239.3',
          headers: { 'x-forwarded-for': '192.0.2.1' },
        })
      ).body,
    ).toBe('172.30.239.3')
  } finally {
    await behind.close()
  }
})

it('separates a failed readiness check from health and retries storage', async () => {
  check.mockRejectedValueOnce(new Error('private diagnostic')).mockResolvedValueOnce(undefined)
  const failed = await app.inject('/api/ready')
  expect(failed.statusCode).toBe(503)
  expect(failed.json()).toEqual({ error: 'Storage unavailable' })
  expect((await app.inject('/api/health')).body).toBe('{"status":"ok"}')
  const ready = await app.inject('/api/ready')
  expect(ready.statusCode).toBe(200)
  expect(ready.json()).toEqual({ status: 'ready' })
  expect(check).toHaveBeenCalledTimes(2)
})

it('keeps exception details and unknown paths out of responses', async () => {
  app.get('/broken', async () => {
    throw new Error('private diagnostic')
  })
  const failed = await app.inject('/broken')
  expect(failed.statusCode).toBe(500)
  expect(failed.json()).toEqual({ error: 'Internal server error' })
  const missing = await app.inject('/private-path')
  expect(missing.statusCode).toBe(404)
  expect(missing.json()).toEqual({ error: 'Not found' })
})
