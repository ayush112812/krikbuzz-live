import { loginRequest, signupRequest, type PublicUser } from '@krikbuzz/shared'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { jwtVerify, SignJWT } from 'jose'
import { z } from 'zod'
import { createAccount, findUser, passwordLogin } from './accounts.js'

declare module 'fastify' {
  interface FastifyRequest {
    user: PublicUser | null
  }
}

const issuer = 'krikbuzz-live'
const audience = 'krikbuzz-api'
const algorithm = 'HS256'
const unavailable = { error: 'Account service unavailable' }
const unauthorized = { error: 'Valid credentials required' }

async function session(user: PublicUser, key: Uint8Array) {
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: algorithm, typ: 'JWT' })
    .setSubject(user.id)
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime('30m')
    .sign(key)
  return { user, token }
}

export function requireUser(db: NodePgDatabase, key: Uint8Array, role?: PublicUser['role']) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const bearer = /^Bearer +([^\s]+)$/i.exec(request.headers.authorization ?? '')?.[1]
    if (!bearer) return reply.code(401).send(unauthorized)
    let id: string
    try {
      const { payload } = await jwtVerify(bearer, key, {
        algorithms: [algorithm],
        issuer,
        audience,
        requiredClaims: ['sub', 'exp', 'iat'],
      })
      id = z.uuid().parse(payload.sub)
    } catch {
      return reply.code(401).send(unauthorized)
    }
    try {
      const user = await findUser(db, id)
      if (!user) return reply.code(401).send(unauthorized)
      if (role && user.role !== role)
        return reply.code(403).send({ error: 'Insufficient permissions' })
      request.user = user
    } catch {
      return reply.code(503).send(unavailable)
    }
  }
}

export function registerAuth(
  app: FastifyInstance,
  db: NodePgDatabase,
  key: Uint8Array,
  reserve?: (ip: string) => Promise<boolean>,
) {
  app.decorateRequest('user', null)
  app.register(
    async (routes) => {
      const login = await passwordLogin(db)
      routes.addHook('onRequest', async (request, reply) => {
        reply.header('Cache-Control', 'no-store')
        if (!reserve) return reply.code(503).send(unavailable)
        try {
          if (!(await reserve(request.ip)))
            return reply.code(429).send({ error: 'Too many attempts. Try again later.' })
        } catch {
          return reply.code(503).send(unavailable)
        }
      })
      routes.post('/signup', { bodyLimit: 8192 }, async (request, reply) => {
        const parsed = signupRequest.safeParse(request.body)
        if (!parsed.success) return reply.code(400).send({ error: 'Invalid signup details' })
        try {
          const user = await createAccount(db, parsed.data, 'fan')
          if (!user) return reply.code(409).send({ error: 'Email already registered' })
          return reply.code(201).send(await session(user, key))
        } catch {
          return reply.code(503).send(unavailable)
        }
      })
      routes.post('/login', { bodyLimit: 8192 }, async (request, reply) => {
        const parsed = loginRequest.safeParse(request.body)
        if (!parsed.success) return reply.code(400).send({ error: 'Invalid login details' })
        try {
          const user = await login(parsed.data.email, parsed.data.password)
          if (!user) return reply.code(401).send({ error: 'Incorrect email or password' })
          return await session(user, key)
        } catch {
          return reply.code(503).send(unavailable)
        }
      })
    },
    { prefix: '/api/auth' },
  )
}
