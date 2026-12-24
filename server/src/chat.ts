import { and, asc, desc, eq, gt } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { chatHistory, chatMessage, chatPageSize, chatRequest } from '@krikbuzz/shared'
import { requireUser } from './auth.js'
import { slidingWindow } from './limit.js'
import type { Moderator } from './moderation.js'
import { cursor } from './replay.js'
import { chatMessages, matches } from './schema.js'
import type { Storage } from './storage.js'
import { matchTransaction } from './transaction.js'

export const chatChannel = (namespace: string) => 'krikbuzz:' + namespace + ':chat'

function serialize(row: typeof chatMessages.$inferSelect) {
  return chatMessage.parse({ ...row, createdAt: row.createdAt.toISOString() })
}

export async function readChat(db: NodePgDatabase, matchId: string, since?: number) {
  const rows = await db
    .select()
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.matchId, matchId),
        since === undefined ? undefined : gt(chatMessages.position, since),
      ),
    )
    .orderBy(since === undefined ? desc(chatMessages.position) : asc(chatMessages.position))
    .limit(chatPageSize + 1)
  const page = rows.slice(0, chatPageSize)
  if (since === undefined) page.reverse()
  return chatHistory.parse({
    messages: page.map(serialize),
    hasMore: since !== undefined && rows.length > chatPageSize,
  })
}

// Omission means the recent tail. An explicit zero starts at the oldest row.
const historyQuery = z.strictObject({ since: cursor.removeDefault().optional() })
type Route = { Params: { id: string } }
const missing = { error: 'Match not found' }
const unavailable = { error: 'Chat temporarily unavailable. Try again shortly.' }

export function registerChat(
  app: FastifyInstance,
  db: NodePgDatabase,
  key: Uint8Array,
  transport: Storage['transport'] | undefined,
  moderator: Moderator | undefined,
  publish?: () => boolean,
) {
  const reserve =
    transport && slidingWindow(transport.commands, transport.namespace, key, 'chat', 5, 10000)
  const stopping = new AbortController()
  app.addHook('preClose', async () => stopping.abort())
  const game = async (id: string) =>
    (await db.select({ id: matches.currentGameId }).from(matches).where(eq(matches.id, id)))[0]?.id

  app.get<Route>('/api/matches/:id/chat', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    reply.header('X-Chat-Mode', moderator ? 'moderated' : 'read-only')
    const query = historyQuery.safeParse(request.query)
    if (!query.success) return reply.code(400).send({ error: 'Invalid chat cursor' })
    try {
      const matchId = request.params.id
      if (!(await game(matchId))) return reply.code(404).send(missing)
      return await readChat(db, matchId, query.data.since)
    } catch {
      return reply.code(503).send(unavailable)
    }
  })

  app.post<Route>(
    '/api/matches/:id/chat',
    { onRequest: requireUser(db, key), bodyLimit: 2048 },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store')
      const input = chatRequest.safeParse(request.body)
      if (!input.success) return reply.code(400).send({ error: 'Invalid chat message' })
      const { id: userId, name: displayName } = request.user!
      const { text } = input.data
      const matchId = request.params.id
      const disconnected = new AbortController()
      const cancel = () => disconnected.abort()
      reply.raw.once('close', cancel)
      if (reply.raw.destroyed) cancel()
      const signal = AbortSignal.any([stopping.signal, disconnected.signal])
      try {
        // Keep the original game label if the match rolls over during moderation.
        // This single read releases its connection before either network call.
        const gameId = await game(matchId)
        if (!gameId) return reply.code(404).send(missing)
        if (!transport || !reserve) return reply.code(503).send(unavailable)
        const retry = await reserve(userId)
        if (retry)
          return reply
            .header('Retry-After', retry)
            .code(429)
            .send({ error: 'Chat rate limit reached' })
        if (!moderator) return reply.code(503).send({ error: 'Chat moderation is not configured.' })
        if ((await moderator.review(text, signal)) === 'block')
          return reply.code(422).send({ error: 'Message blocked. Please keep it respectful.' })
        signal.throwIfAborted()
        const saved = await matchTransaction(db, async (tx) => {
          signal.throwIfAborted()
          const [row] = await tx
            .insert(chatMessages)
            .values({ matchId, gameId, userId, displayName, text })
            .returning()
          return serialize(row!)
        })
        // Only publish a wakeup. A lost hint cannot undo a successful COMMIT.
        void Promise.resolve()
          .then(async () => {
            if (publish?.() !== false)
              await transport.commands.run((c) =>
                c.publish(chatChannel(transport.namespace), matchId),
              )
          })
          .catch(() => app.log.warn('Chat notification unavailable, polling continues'))
        return reply.code(201).send(saved)
      } catch {
        return reply.code(503).send(unavailable)
      } finally {
        reply.raw.off('close', cancel)
      }
    },
  )
}
