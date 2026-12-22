import Fastify from 'fastify'
import type { HealthResponse } from '@krikbuzz/shared'
import type { Storage } from './storage.js'

export function createApp(storage: Storage, logging = true) {
  const app = Fastify({
    disableRequestLogging: true,
    logger: logging && {
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.body',
          'password',
          'token',
          'err',
        ],
        remove: true,
      },
    },
  })
  app.addHook('onClose', async () => storage.close())
  app.setErrorHandler((_error, request, reply) => {
    request.log.error('Request failed')
    return reply.code(500).send({ error: 'Internal server error' })
  })
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'Not found' }))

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
