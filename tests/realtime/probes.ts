import { monitorEventLoopDelay } from 'node:perf_hooks'
import type pg from 'pg'
import { distribution } from './loopback.js'

// The driver and workers share the host monotonic clock. Check its origin
// against a round trip over IPC before comparing worker times to COMMIT.
export const clock = () => Number(process.hrtime.bigint()) / 1e6

export function loopDelay() {
  const lag = monitorEventLoopDelay({ resolution: 10 })
  lag.enable()
  return () => {
    lag.disable()
    return { p99: lag.percentile(99) / 1e6, max: lag.max / 1e6 }
  }
}

// pg supports callbacks (pool.query) and promises (transactions). Observe
// completion without recording statements, parameters or returned rows.
function observe<T extends (...args: never[]) => unknown>(
  method: T,
  start: (statement: unknown) => (value: unknown) => void,
) {
  return new Proxy(method, {
    apply(target, receiver, args) {
      const done = start(args[0])
      const callback = args.at(-1)
      if (typeof callback === 'function') {
        args[args.length - 1] = function (this: unknown, ...values: unknown[]) {
          if (!values[0]) done(values[1])
          return callback.apply(this, values)
        }
        return Reflect.apply(target, receiver, args)
      }
      return Reflect.apply(target, receiver, args).then((value: unknown) => {
        done(value)
        return value
      })
    },
  })
}

type Timing = { wait: number; read: number }
type Trace = {
  postgres?: number
  redis?: number
  watermark?: Timing
  batch?: Timing
  dispatched?: number
}

export function observePool(...pools: pg.Pool[]) {
  const seen = new WeakSet<pg.PoolClient>()
  const acquired = new WeakMap<pg.PoolClient, number>()
  const transactions: { queries: number; duration: number; lock: number; settlement: boolean }[] =
    []
  const waits: number[] = []
  const auth: Timing[] = []
  const boards: Timing[] = []
  const trace: Record<number, Trace> = {}
  const mark = (seq: number) => (trace[seq] ??= {})
  let watermark: Timing | undefined
  let reading: Trace | undefined
  let waiting = 0
  let connections = 0
  let busy = 0
  const loop = loopDelay()
  function instrument(client: pg.PoolClient) {
    if (seen.has(client)) return
    seen.add(client)
    let started = 0
    let queries = 0
    let lock = 0
    let settlement = false
    let measured = false
    client.query = observe(client.query, (statement) => {
      const text = String((statement as { text?: string }).text ?? statement)
        .trim()
        .toLowerCase()
      const at = clock()
      const wait = acquired.get(client)!
      if (text.startsWith('begin')) {
        started = at
        queries = lock = 0
        measured = settlement = false
      }
      if (started) queries++
      if (text.startsWith('update "predictions"')) settlement = true
      if (text.startsWith('insert into "predictions"') || text.startsWith('insert into "balls"'))
        measured = true
      return () => {
        const end = clock()
        const timing = { wait, read: end - at }
        if (text.includes('as leaderboard')) boards.push(timing)
        if (text.includes('from "users"')) auth.push(timing)
        if (text.startsWith('select "latest_seq" from "matches"')) watermark = timing
        if (reading && text.includes('from "balls"')) reading.batch = timing
        if (/for (update|share)$/.test(text) && started) lock = timing.read
        if (text === 'commit') {
          if (measured) transactions.push({ queries, duration: end - started, lock, settlement })
          started = 0
        }
      }
    })
  }
  for (const pool of pools) {
    pool.connect = observe(pool.connect, () => {
      const at = clock()
      return (value) => {
        const client = value as pg.PoolClient
        const wait = clock() - at
        waits.push(wait)
        acquired.set(client, wait)
        instrument(client)
        connections = Math.max(
          connections,
          pools.reduce((n, p) => n + p.totalCount, 0),
        )
        busy = Math.max(
          busy,
          pools.reduce((n, p) => n + p.totalCount - p.idleCount, 0),
        )
        waiting = Math.max(
          waiting,
          pools.reduce((n, p) => n + p.waitingCount, 0),
        )
      }
    })
  }
  function summary(rows: typeof transactions) {
    return {
      count: rows.length,
      calls: distribution(rows.map((t) => t.queries)),
      transactionMs: distribution(rows.map((t) => t.duration)),
      lockReadMs: distribution(rows.map((t) => t.lock)),
    }
  }
  function reads(rows: Timing[]) {
    return {
      count: rows.length,
      waitMs: distribution(rows.map((t) => t.wait)),
      queryMs: distribution(rows.map((t) => t.read)),
    }
  }
  return {
    hint(seq: number) {
      mark(seq).postgres ??= clock()
    },
    redis(seq: number) {
      mark(seq).redis ??= clock()
    },
    dispatch(seq: number) {
      reading = mark(seq)
      if (watermark) reading.watermark = watermark
    },
    dispatched(seq: number) {
      mark(seq).dispatched = clock()
      reading = undefined
    },
    report: () => ({
      connections,
      busy,
      waiting,
      acquireMs: distribution(waits),
      loopMs: loop(),
      auth: reads(auth),
      boards: reads(boards),
      trace,
      ordinary: summary(transactions.filter((t) => !t.settlement)),
      settlement: summary(transactions.filter((t) => t.settlement)),
    }),
  }
}
export type Metrics = ReturnType<ReturnType<typeof observePool>['report']>
