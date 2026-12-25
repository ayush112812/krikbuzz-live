import type { FastifyInstance } from 'fastify'
import { eq, sql } from 'drizzle-orm'
import { chatHeads, matches as matchRows } from './schema.js'
import { chatChannel } from './chat.js'
import type { PoolClient } from 'pg'
import { WebSocket, WebSocketServer } from 'ws'
import { channel, hint, redisLink, summaryChannel } from './redis.js'
import { dispatcher } from './dispatch.js'
import { listenForBalls } from './listener.js'
import { cursor } from './replay.js'
import type { Storage } from './storage.js'
import { subscription } from './subscription.js'

export type RealtimeOptions = {
  instance?: string
  postgresHints?: boolean
  authWindowMs?: number
  pollMs?: number
  chatPollMs?: number
  heartbeatMs?: number
  maxBufferedBytes?: number
  // Internal synchronization points for network tests, never controlled by a request.
  hooks?: {
    registered?: (socket: WebSocket) => Promise<void>
    captured?: (through: number) => Promise<void>
    redisHint?: (seq: number) => boolean
    chatPublish?: () => boolean
    chatHint?: () => boolean
    status?: (read: () => HubStatus) => void
    listener?: (client: PoolClient) => void
    hint?: (seq: number) => boolean
    dispatch?: (since: number, through: number) => Promise<void>
    dispatched?: (seq: number) => void
    count?: (active: number) => void
  }
}

export interface HubStatus {
  active: number
  slow: number
  redisHints: number
  malformed: number
  subscriber?: { ready: boolean; errors: number } | undefined
  commands?: { ready: boolean; errors: number } | undefined
  cache?: { hits: number; misses: number } | undefined
  database: { total: number; idle: number; waiting: number }
  matches: Record<string, ReturnType<ReturnType<typeof dispatcher>['status']>>
}

export function registerRealtime(
  app: FastifyInstance,
  db: Storage['db'],
  options: RealtimeOptions = {},
  transport?: Storage['transport'],
  live: Storage['db'] = db,
) {
  const { hooks } = options
  const { log } = app
  const server = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: 1024,
    maxFragments: 16,
  })
  const matches = new Map<string, ReturnType<typeof dispatcher>>()
  const waiting = new WeakSet<WebSocket>()
  let listener: AbortController | undefined
  let listening: Promise<void> | undefined
  let stopping = false
  let slow = 0
  let redisHints = 0
  let malformed = 0
  const subscriber =
    transport &&
    redisLink(transport.url, async (client) => {
      await client.subscribe(channel(transport.namespace), (raw) => {
        try {
          if (raw.length > 256) throw new Error('Oversized hint')
          const { matchId, seq } = hint.parse(JSON.parse(raw))
          redisHints++
          if (hooks?.redisHint?.(seq) !== false) matches.get(matchId)?.wake(seq)
        } catch {
          if (++malformed === 1) log.warn('Invalid Redis delivery notification')
        }
      })
      await client.subscribe(summaryChannel(transport.namespace), (id) => {
        if (id.length <= 64) void matches.get(id)?.refreshSummaries()
      })
      await client.subscribe(chatChannel(transport.namespace), (id) => {
        if (id.length <= 64 && hooks?.chatHint?.() !== false) matches.get(id)?.chat.wake()
      })
      for (const match of matches.values()) {
        match.wake()
        match.chat.wake()
      }
    })
  app.addHook('onReady', async () => {
    await Promise.all([transport?.commands.start(), subscriber?.start()])
  })
  const pools = [...new Set([db.$client, live.$client])]
  const count = (key: 'totalCount' | 'idleCount' | 'waitingCount') =>
    pools.reduce((sum, pool) => sum + pool[key], 0)
  const status = (): HubStatus => ({
    active: server.clients.size,
    slow,
    redisHints,
    malformed,
    subscriber: subscriber?.status(),
    commands: transport?.commands.status(),
    cache: transport?.cache.status(),
    database: {
      total: count('totalCount'),
      idle: count('idleCount'),
      waiting: count('waitingCount'),
    },
    matches: Object.fromEntries([...matches].map(([id, match]) => [id, match.status()])),
  })
  hooks?.status?.(status)
  const diagnostics = setInterval(
    () => log.info({ instance: options.instance, ...status() }, 'Hub status'),
    30000,
  )
  diagnostics.unref()

  function startListener() {
    if (listener || options.postgresHints === false || stopping) return
    listener = new AbortController()
    listening = listenForBalls(
      db.$client,
      listener.signal,
      log,
      (client) => {
        hooks?.listener?.(client)
        for (const match of matches.values()) match.wake()
      },
      (id, seq) => {
        if (hooks?.hint?.(seq) !== false) matches.get(id)?.wake(seq)
      },
    )
  }

  function join(socket: WebSocket, id: string, since: number) {
    const match = matches.get(id) ?? dispatcher(live, db, id, log, options)
    matches.set(id, match)
    const fan = subscription(
      socket,
      db,
      id,
      since,
      log,
      options.maxBufferedBytes,
      transport?.cache,
      () => slow++,
    )
    match.fans.add(fan)
    hooks?.count?.(server.clients.size)
    log.info({ active: server.clients.size }, 'WebSocket registered')
    socket.on('error', () => log.warn('WebSocket transport error'))
    socket.on('message', () => socket.close(1008, 'Read only'))
    socket.on('pong', () => waiting.delete(socket))
    socket.once('close', (code) => {
      match.fans.delete(fan)
      if (!match.fans.size) {
        match.stop()
        matches.delete(id)
      }
      if (!matches.size) {
        listener?.abort()
        listener = undefined
      }
      hooks?.count?.(server.clients.size)
      log.info({ active: server.clients.size, code, ...match.status() }, 'WebSocket closed')
    })

    async function begin() {
      await hooks?.registered?.(socket)
      if (socket.readyState !== WebSocket.OPEN) return
      const [snapshot] = await db
        .select({
          through: matchRows.latestSeq,
          chat: chatHeads.latest,
          summary: sql<number>`(select coalesce(max(position),0) from innings_summaries where match_id=${id})`,
          commentary: sql<number>`(select coalesce(max(position),0) from commentary_events where match_id=${id})`,
        })
        .from(matchRows)
        .leftJoin(chatHeads, eq(chatHeads.matchId, matchRows.id))
        .where(eq(matchRows.id, id))
      if (socket.readyState !== WebSocket.OPEN) return
      if (!snapshot) return socket.close(4404, 'Match not found')
      const { through, chat } = snapshot
      if (since > through) return socket.close(4409, 'Refresh match snapshot')
      const end = match.captured(through, snapshot.commentary, snapshot.summary)
      match.chat.start(chat ?? 0)
      startListener()
      await hooks?.captured?.(through)
      await fan.replay(end)
    }
    void begin().catch(fan.failed)
  }

  app.server.on('upgrade', (request, socket, head) => {
    function reject(status: string) {
      socket.once('error', () => socket.destroy())
      socket.end('HTTP/1.1 ' + status + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
    }
    if (stopping) return reject('503 Service Unavailable')
    const url = request.url ?? ''
    const path = url.split('?', 1)[0]
    if (path !== '/ws') return reject('404 Not Found')
    const params = new URLSearchParams(url.slice(path.length))
    const id = params.get('matchId')
    const since = cursor.safeParse(params.get('since') ?? undefined)
    if (
      !id ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(id) ||
      params.getAll('matchId').length !== 1 ||
      !since.success ||
      params.getAll('since').length > 1
    )
      return reject('400 Bad Request')
    server.handleUpgrade(request, socket, head, (ws) => join(ws, id, since.data))
  })

  const heartbeat = setInterval(() => {
    for (const socket of server.clients) {
      if (socket.readyState !== WebSocket.OPEN) continue
      if (waiting.has(socket)) socket.terminate()
      else {
        waiting.add(socket)
        socket.ping()
      }
    }
  }, options.heartbeatMs ?? 15000)
  heartbeat.unref()

  // Upgraded sockets outlive HTTP requests. Close them before Fastify waits
  // for connections and before storage starts draining the pool.
  app.addHook('preClose', async () => {
    stopping = true
    clearInterval(diagnostics)
    clearInterval(heartbeat)
    listener?.abort()
    for (const match of matches.values()) match.stop()
    const closed = new Promise<void>((resolve) => server.close(() => resolve()))
    for (const socket of server.clients) socket.close(1001, 'Server shutting down')
    const deadline = setTimeout(() => {
      for (const socket of server.clients) socket.terminate()
    }, 1000)
    await closed
    clearTimeout(deadline)
    await Promise.all([listening, subscriber?.close()])
  })
  return () => !subscriber || subscriber.status().ready
}
