import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { HubStatus } from '../../server/src/realtime.js'
import { publicationStatus, type startPublisher } from '../../server/src/publisher.js'
import { advanceMatch, intervalMs } from '../../server/src/writer.js'
import { matchTransaction } from '../../server/src/transaction.js'
import { fixture } from '../fixture.js'
import { isolatedMatch } from '../match-fixture.js'
import { Fan } from './fan.js'
import { until } from './loopback.js'
import { players } from './prediction-load.js'
import type { Metrics } from './probes.js'

type Options = {
  ask?: import('../ask/fixture.js').Mode
  postgresHints?: boolean
  pollMs?: number
  authWindowMs?: number
  drop?: number[]
  failRead?: boolean
  chat?: boolean
  metered?: boolean
  continuous?: boolean
  parked?: boolean
  dropChat?: boolean
  failChatPublish?: boolean
  slow?: boolean
  crash?: 'before' | 'after'
}
type Role = 'A' | 'B' | 'publisher'
export type Setup = Options & { role: Role; schema: string; key: string; redisUrl: string }
type PublisherStatus = ReturnType<ReturnType<typeof startPublisher>['status']>
type WorkerStatus = HubStatus & {
  clock: number
  metrics?: Metrics
  moderation?: ReturnType<import('../../server/src/moderation.js').Moderator['status']>
}

export async function eventually(test: () => Promise<boolean>, timeout = 8000) {
  const deadline = performance.now() + timeout
  while (!(await test())) {
    assert(performance.now() < deadline, 'Timed out waiting for worker state')
    await delay(25)
  }
}

export async function cluster(redisUrl = fixture.redisUrl) {
  const match = await isolatedMatch()
  const key = randomBytes(32).toString('hex')
  const stops = new Set<() => Promise<void>>()
  const fans: Fan[] = []
  const clock = Date.now() + 60000
  const commits: { seq: number; before: number; ack: number }[] = []

  async function worker<R extends Role>(role: R, options: Options = {}) {
    const child = fork(new URL('./worker.ts', import.meta.url), [], {
      execArgv: ['--import', 'tsx'],
    })
    const exited = once(child, 'exit')
    const stop = async () => {
      if (child.connected) child.disconnect()
      const timer = setTimeout(() => child.kill(), 6000)
      try {
        const [code] = await exited
        assert.equal(code, options.crash ? 42 : 0, 'Unexpected worker exit')
        stops.delete(stop)
      } finally {
        clearTimeout(timer)
      }
    }
    stops.add(stop)
    const ready = once(child, 'message', { signal: AbortSignal.timeout(15000) })
    child.send({
      schema: match.schema,
      key: role === 'publisher' ? '' : key,
      redisUrl,
      role,
      ...options,
    } satisfies Setup)
    const [{ origin, pid }] = await ready
    assert.equal(pid, child.pid)
    if (role !== 'publisher') assert.equal(new URL(origin).hostname, '127.0.0.1')
    async function status(command = 'status') {
      const response = once(child, 'message', { signal: AbortSignal.timeout(3000) })
      child.send(command)
      const [result] = await response
      return result as R extends 'publisher' ? PublisherStatus : WorkerStatus
    }
    return { role, origin: origin as string, pid: pid as number, status, stop, exited }
  }

  async function connect(origin: string, since: number, count = 1, through = since) {
    const group = Array.from({ length: count }, () => new Fan(since))
    fans.push(...group)
    await join(group, origin, through)
    return group
  }
  async function tick(count = 1) {
    for (let i = 0; i < count; i++) {
      const seq = commits.length + 1
      const { step, before } = await matchTransaction(match.db, async (tx) => {
        const step = await advanceMatch(tx, 'demo', 'auto', new Date(clock + seq * intervalMs))
        return { step, before: performance.now() }
      })
      const ack = performance.now()
      assert.equal(step.kind, 'committed')
      assert.equal(step.seq, seq)
      commits.push({ seq, before, ack })
    }
  }
  async function progress() {
    const [row] = await publicationStatus(match.pool)
    return row!
  }
  async function drained(through: number) {
    await eventually(async () => (await progress()).published === through, 20000)
  }
  async function close() {
    for (const fan of fans) fan.socket?.terminate()
    try {
      const results = await Promise.allSettled([...stops].map((stop) => stop()))
      for (const result of results) if (result.status === 'rejected') throw result.reason
    } finally {
      await match.close()
    }
  }
  return {
    ...match,
    players: (count: number): Promise<string[]> => players(match.db, key, count),
    connectPool: match.connect,
    worker,
    connect,
    tick,
    commits,
    fans,
    progress,
    drained,
    close,
  }
}

export type Cluster = Awaited<ReturnType<typeof cluster>>

export async function join(group: Fan[], origin: string, through: number) {
  for (const fan of group) fan.connect(origin)
  await until(
    () => group.every((f) => !!f.socket && f.ready?.through === through),
    8000,
    'Subscriptions failed',
  )
}
export async function received(fans: Fan[], seq: number) {
  await until(() => fans.every((f) => f.cursor === seq), 5000, 'Incomplete delivery range')
}
