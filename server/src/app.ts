import Fastify from 'fastify'
import { randomBytes } from 'node:crypto'
import type { Writable } from 'node:stream'
import { registerAuth } from './auth.js'
import { registerMatches } from './matches.js'
import { registerRealtime, type RealtimeOptions } from './realtime.js'
import type { HealthResponse } from '@krikbuzz/shared'
import type { Storage } from './storage.js'

export function createApp(
  storage: Storage | Pick<Storage, 'check' | 'close'>,
  logging: boolean | Writable = true,
  key: Uint8Array = randomBytes(32),
  realtime?: RealtimeOptions,
) {
  const app = Fastify({
    disableRequestLogging: true,
    requestIdHeader: false,
    logger: logging && {
      ...(typeof logging === 'boolean' ? {} : { stream: logging }),
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.body',
          'authorization',
          'body',
          'passwordHash',
          'signingKey',
          'req.url',
          'res.body',
          'password',
          'token',
          'err',
        ],
        remove: true,
      },
    },
  })
  app.addHook('onClose', async () => storage.close())
  app.setErrorHandler((error, request, reply) => {
    const code = (error as { statusCode?: number }).statusCode
    if (code === 429) return reply.code(429).send({ error: 'Too many attempts. Try again later.' })
    if (code === 400 || code === 413 || code === 415)
      return reply.code(code).send({ error: 'Invalid request' })
    request.log.error('Request failed')
    return reply.code(500).send({ error: 'Internal server error' })
  })
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'Not found' }))
  if ('db' in storage) {
    registerAuth(app, storage.db, key)
    registerMatches(app, storage.db, key)
    registerRealtime(app, storage.db, realtime)
  }

  app.get('/api/health', (): HealthResponse => ({ status: 'ok' }))
  app.get('/api/ready', async (_request, reply) => {
    try {
      await storage.check()
      return { status: 'ready' }
    } catch {
      return reply.code(503).send({ error: 'Storage unavailable' })
    }
  })
  return app
}
