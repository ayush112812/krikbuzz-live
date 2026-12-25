import { createClient } from 'redis'
import { z } from 'zod'

export const hint = z.strictObject({
  matchId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  seq: z.int().positive().max(2147483647),
})

export const summaryChannel = (namespace: string) => 'krikbuzz:' + namespace + ':summaries'
export function channel(namespace: string) {
  return 'krikbuzz:' + namespace + ':balls'
}

type Client = ReturnType<typeof createClient>

// One owner per TCP connection. Recreate a failed subscription from scratch,
// including its acknowledgement, before announcing readiness again.
export function redisLink(url: string, subscribe?: (client: Client) => Promise<void>) {
  let client: Client | undefined
  let ready = false
  let stopped = false
  let retry: NodeJS.Timeout | undefined
  let opening: Promise<void> | undefined
  let backoff = 100
  let errors = 0
  let lastWarning = -Infinity

  function lost(current: Client) {
    if (current !== client) return
    ready = false
    client = undefined
    if (current.isOpen) current.destroy()
    if (stopped) return
    errors++
    if (performance.now() - lastWarning >= 10000) {
      console.warn(subscribe ? 'Redis subscription unavailable' : 'Redis commands unavailable')
      lastWarning = performance.now()
    }
    retry = setTimeout(() => {
      retry = undefined
      void start()
    }, backoff)
    backoff = Math.min(2000, backoff * 2)
  }

  // The driver's queue deadline alone does not bound a reply already on the wire.
  async function bounded<T>(current: Client, operation: Promise<T>, ms: number) {
    let timer: NodeJS.Timeout | undefined
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            lost(current)
            reject(new Error('Redis deadline exceeded'))
          }, ms)
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }

  async function open() {
    const current = createClient({
      url,
      disableClientInfo: true,
      socket: { connectTimeout: 500, reconnectStrategy: false },
      disableOfflineQueue: true,
      commandsQueueMaxLength: 128,
    })
    client = current
    current.on('error', () => lost(current))
    try {
      await current.connect()
      if (stopped || current !== client) return
      if (subscribe) await bounded(current, subscribe(current), 500)
      if (current === client && !stopped) {
        ready = true
        backoff = 100
      }
    } catch {
      lost(current)
    }
  }

  function start() {
    if (!stopped && !retry && !ready)
      opening ??= open().finally(() => {
        opening = undefined
      })
    return opening
  }

  async function run<T>(command: (c: Client) => Promise<T>, ms = 350) {
    if (!ready || !client || subscribe) throw new Error('Redis unavailable')
    return bounded(client, command(client), ms)
  }

  async function close() {
    stopped = true
    clearTimeout(retry)
    await opening
    if (client) lost(client)
  }

  return { start, run, close, status: () => ({ ready, errors }) }
}

export type RedisLink = ReturnType<typeof redisLink>
