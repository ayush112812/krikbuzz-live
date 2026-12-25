import Fastify from 'fastify'
import { randomBytes } from 'node:crypto'
import type { Writable } from 'node:stream'
import { slidingWindow } from './limit.js'
import { registerAuth } from './auth.js'
import { registerAsk, type askSettings } from './ask.js'
import { registerSummaries } from './summaries.js'
import { registerChat } from './chat.js'
import type { Moderator } from './moderation.js'
import { registerMatches } from './matches.js'
import { registerPredictions } from './predictions.js'
import { registerRealtime, type RealtimeOptions } from './realtime.js'
import type { HealthResponse } from '@krikbuzz/shared'
import type { Storage } from './storage.js'

export function createApp(
  storage: Pick<Storage, 'check' | 'close'> & Partial<Pick<Storage, 'db' | 'live' | 'transport'>>,
  logging: boolean | Writable = true,
  key: Uint8Array = randomBytes(32),
  realtime?: RealtimeOptions,
  moderator?: Moderator,
  trustedProxy?: string,
  ask?: ReturnType<typeof askSettings>,
) {
  const app = Fastify({
    // One direct IPv4 peer. Never walk a chain supplied by the browser.
    trustProxy: trustedProxy ? (address, hop) => hop === 0 && address === trustedProxy : false,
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
  let subscribed: (() => boolean) | undefined
  if (storage.db) {
    const { db, transport } = storage
    const reserve =
      transport &&
      slidingWindow(
        transport.commands,
        transport.namespace,
        key,
        'auth',
        20,
        realtime?.authWindowMs ?? 60000,
      )
    registerAuth(app, db, key, reserve && (async (ip) => (await reserve(ip)) === 0))
    registerAsk(app, db, key, transport, ask)
    registerSummaries(app, db)
    registerChat(app, db, key, transport, moderator, realtime?.hooks?.chatPublish)
    registerMatches(app, db, key, transport?.cache)
    registerPredictions(app, db, key)
    subscribed = registerRealtime(app, db, realtime, transport, storage.live)
  }

  app.get('/api/health', (): HealthResponse => ({ status: 'ok' }))
  app.get('/api/ready', async (_request, reply) => {
    try {
      await storage.check()
      if (subscribed && !subscribed()) throw new Error('Subscription unavailable')
      return { status: 'ready' }
    } catch {
      return reply.code(503).send({ error: 'Storage unavailable' })
    }
  })
  return app
}
