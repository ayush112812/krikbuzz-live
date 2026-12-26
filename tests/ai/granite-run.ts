import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { drizzle } from 'drizzle-orm/node-postgres'
import { cloudflare } from '../../server/src/cloudflare.js'
import { recentBalls } from '../../server/src/cache.js'
import { redisLink } from '../../server/src/redis.js'
import { fixture } from '../fixture.js'
import { runOne, workerSettings } from '../../server/src/commentary.js'
import { advanceMatch } from '../../server/src/writer.js'
import { runSimulator } from '../../server/src/simulator.js'
import { readBallBatch } from '../../server/src/replay.js'
import { cluster, eventually } from '../realtime/cluster.js'
import { Fan } from '../realtime/fan.js'
import { distribution } from '../realtime/loopback.js'
import { compare, type Commit } from '../realtime/measurement.js'
import { observePool } from '../realtime/probes.js'
import { quality } from './cases.js'
import { boundedGranite, ceiling } from './granite-budget.js'

async function credentials() {
  if (
    process.argv.length !== 3 ||
    process.argv[2] !== '--owner-granite-120' ||
    process.env.CI ||
    process.env.NODE_ENV !== 'development' ||
    process.stdin.isTTY ||
    process.env.GROQ_API_KEY ||
    process.env.CLOUDFLARE_API_TOKEN
  )
    throw new Error()
  let data = ''
  for await (const chunk of process.stdin) {
    data += chunk
    if (data.length > 1024) throw new Error()
  }
  const { account, token } = JSON.parse(data)
  if (typeof token !== 'string' || !/^\S{24,512}$/.test(token) || typeof account !== 'string')
    throw new Error()
  return cloudflare(account, token)
}

async function main() {
  const mock = process.argv.length === 3 && process.argv[2] === '--mock'
  const modes = [
    'ok',
    'invalid',
    'no-usage',
    'slow',
    'rate',
    'interrupt',
    'duplicate',
    'locked',
  ] as const
  const mode = mock ? (process.env.GRANITE_FIXTURE ?? 'ok') : 'real'
  if (mock && !modes.some((x) => x === mode)) throw new Error()
  let mockHits = 0
  const mockTransport: typeof fetch = async (_url, init) => {
    mockHits++
    if (mode === 'interrupt') abort.abort()
    await sleep(mode === 'slow' ? 3400 : 1029, undefined, { signal: init?.signal ?? undefined })
    if (mode === 'rate')
      return new Response(null, { status: 429, headers: { 'retry-after': '120' } })
    return Response.json({
      usage: mode === 'no-usage' ? undefined : { prompt_tokens: 74, completion_tokens: 6 },
      choices: [
        {
          finish_reason: 'stop',
          message: { content: JSON.stringify({ pick: mode === 'invalid' ? 'Z' : 'A' }) },
        },
      ],
    })
  }
  const gate = boundedGranite(
    mock ? cloudflare('a'.repeat(32), 'fixture', mockTransport) : await credentials(),
  )
  const count = mock && mode !== 'ok' ? 4 : ceiling.requests
  const c = await cluster()
  const pool = c.connectPool()
  const worker = drizzle(pool)
  const link = redisLink(fixture.redisUrl)
  const stop = new AbortController()
  const abort = new AbortController()
  const cancel = () => {
    gate.close('shutdown')
    abort.abort()
    stop.abort()
  }
  const timer = setTimeout(cancel, 350000)
  process.once('SIGINT', cancel)
  process.once('SIGTERM', cancel)
  let lock
  const jobs: Promise<void>[] = []
  let monitor: Promise<void> | undefined
  const errors: string[] = []
  const commits: Commit[] = []
  const times: number[] = []
  const completeMs: number[] = []
  const linesAt: number[] = []
  let skippedClaims = 0
  let peak = 0,
    oldest = 0,
    writerErrors = 0
  try {
    // Exclude a second evaluation in this test DB. Never keep a transaction
    // open while contacting a provider. The key never enters a child environment.
    lock = await pool.connect()
    lock.on('error', cancel)
    assert((await lock.query('select pg_try_advisory_lock(19142,120) ok')).rows[0].ok)
    await link.start()
    const cache = recentBalls(link, c.schema)
    const settings = workerSettings(gate.provider, {
      AI_PROFILE: 'continuous',
      COMMENTARY_MAX_TOKENS: '16',
      AI_CLOUDFLARE_RPD: '120',
      AI_CLOUDFLARE_TPD: '32000',
      AI_CLOUDFLARE_RPM: '30',
      AI_CLOUDFLARE_DAILY_CENTS: '1',
      AI_CLOUDFLARE_CONCURRENCY: '2',
    })
    const [a, b, publisher] = await Promise.all([
      c.worker('A'),
      c.worker('B'),
      c.worker('publisher'),
    ])
    await eventually(async () => (await publisher.status()).ready)
    await Promise.all([c.connect(a.origin, 0, 25), c.connect(b.origin, 0, 25)])
    const hubs = [a, b]
    await Promise.all(hubs.map((h) => h.status('start')))
    const pressure = observePool(c.pool, pool)
    for (const fan of c.fans)
      fan.socket!.on('message', (raw) => {
        const { type, seq, commentaryStatus } = JSON.parse(raw.toString())
        if (type === 'commentary' || (type === 'ball' && commentaryStatus === 'ready')) {
          if (times[seq] !== undefined) linesAt.push(performance.now() - times[seq]!)
        }
      })
    async function sample() {
      const {
        rows: [r],
      } = await pool.query(`select count(*)::int n,
       coalesce(max(extract(epoch from clock_timestamp()-created_at)*1000),0)::float8 age
       from balls where commentary_status in ('pending','processing')`)
      peak = Math.max(peak, r.n)
      oldest = Math.max(oldest, r.age)
      return { pending: r.n, oldestMs: r.age }
    }
    async function generate(seq: number) {
      try {
        // Schedule exactly once from a successful commit. No polling of historical rows.
        if (gate.report().stopped) return
        const processBall = () => runOne(worker, settings, abort.signal, cache, seq)
        async function blockedClaim() {
          // Reproduce the publisher holding the new row during the first claim.
          const blocker = await pool.connect()
          try {
            await blocker.query('begin')
            await blocker.query('select seq from balls where seq=$1 for update', [seq])
            const result = await processBall()
            assert.equal(result.kind, 'idle')
            return result
          } finally {
            await blocker.query('rollback')
            blocker.release()
          }
        }
        // SKIP LOCKED may return idle before a reservation exists. Only repeat
        // that local claim. A provider result (even pending) ends this job.
        const until = performance.now() + 1500
        let blockFirst = mode === 'locked'
        do {
          if (gate.report().stopped) return
          const results = blockFirst
            ? [await blockedClaim()]
            : await Promise.all(
                mode === 'duplicate' ? [processBall(), processBall()] : [processBall()],
              )
          blockFirst = false
          const active = results.filter((x) => x.kind !== 'idle')
          if (!active.length) {
            skippedClaims++
            await sleep(40)
            continue
          }
          if (active.length !== 1) errors.push('duplicate worker')
          const result = active[0]!
          if (result.kind === 'ready') completeMs.push(performance.now() - times[seq]!)
          else gate.close('denied' in result ? result.denied : result.kind)
          return
        } while (performance.now() < until)
        gate.close('unclaimed row')
      } catch {
        gate.close('worker error')
        errors.push('worker')
      }
    }
    let drained = false
    monitor = (async () => {
      while (!drained && !abort.signal.aborted) {
        await sample()
        await sleep(500)
      }
    })().catch(() => {
      errors.push('queue')
      cancel()
    })
    await runSimulator(async () => {
      try {
        const r = await advanceMatch(c.db, 'demo', 'auto')
        if (r.kind === 'committed') {
          const ack = performance.now()
          commits.push({ seq: r.seq, before: r.timing!.commitStart, ack })
          times[r.seq] = ack
          if (r.seq <= count) jobs.push(generate(r.seq))
          if (r.seq >= count) stop.abort()
        }
        return r
      } catch (e) {
        writerErrors++
        throw e
      }
    }, stop.signal)
    await Promise.all(jobs)
    drained = true
    await monitor
    await sleep(2800)
    const end = commits.at(-1)?.seq ?? 0
    const ledger = await readBallBatch(c.db, 'demo', 0, end)
    const gaps = ledger
      .slice(1)
      .map((v, i) => Date.parse(v.createdAt) - Date.parse(ledger[i]!.createdAt))
    const measured = c.fans.slice()
    // Only enrichment is mutable. Validate any delivered line separately.
    let mismatched = 0,
      duplicates = 0,
      missingLines = 0
    const canonical = ledger.map((x) => ({
      ...x,
      commentary: null,
      commentaryStatus: 'pending' as const,
    }))
    const scores = measured.map((f) => {
      const seen = new Set<number>()
      const accept = (seq: number, line: string | null) => {
        if (!line || ledger[seq - 1]?.commentary !== line) mismatched++
        if (seen.has(seq)) duplicates++
        seen.add(seq)
      }
      const receipts = f.receipts.map((r) => {
        if (r.ball.commentaryStatus === 'ready') accept(r.ball.seq, r.ball.commentary)
        else if (r.ball.commentary) mismatched++
        return { ...r, ball: { ...r.ball, commentary: null, commentaryStatus: 'pending' as const } }
      })
      for (const event of f.commentary) accept(event.seq, event.commentary)
      missingLines += ledger.filter((x) => x.commentary && !seen.has(x.seq)).length
      return Object.assign(new Fan(0), { receipts })
    })
    const live = compare(scores, canonical, new Map(commits.map((x) => [x.seq, x])))
    const socketErrors = measured.reduce((n, f) => n + f.errors + f.unexpectedCloses, 0)
    const pressureByHub = await Promise.all(
      hubs.map(async (h) => {
        const { connections, busy, waiting, acquireMs } = (await h.status('report')).metrics!
        return { connections, busy, waiting, acquireMs }
      }),
    )
    const { connections, busy, waiting, acquireMs } = pressure.report()
    const { rows } = await pool.query(`select outcome,latency_ms,input_tokens,output_tokens,
     extract(epoch from cooldown-finished_at)::float8 retry_seconds,
     provider,model,feature,recovery,
     count(*) over(order by started_at range between interval '60 seconds' preceding and current row)::int rpm
     from ai_requests`)
    const events = (await pool.query('select seq from commentary_events')).rows
    const distinct = new Set(events.map((e) => e.seq))
    const queue = await sample()
    const latency = distribution(rows.map((r) => r.latency_ms).filter(Number.isFinite))
    const ready = ledger.filter((x) => x.commentaryStatus === 'ready')
    const usage = gate.report()
    const outcomes: Record<string, number> = {}
    for (const r of rows)
      outcomes[r.outcome ?? 'unfinished'] = (outcomes[r.outcome ?? 'unfinished'] ?? 0) + 1
    // Resume across hubs from a deliberately older saved cursor after the live window.
    let replayed = 0,
      rejoins: number[] = []
    if (end > 0)
      try {
        await Promise.all(measured.slice(0, 10).map((f) => f.disconnect()))
        const since = Math.max(0, end - 6)
        const group = await c.connect(b.origin, since, 10, end)
        const replay = compare(group, ledger.slice(since), new Map(), true)
        replayed = replay.report.actual
        rejoins = group.map((f) => f.ready!.duration)
        if (!replay.passed || group.some((f) => f.errors || f.unexpectedCloses))
          errors.push('replay')
      } catch {
        errors.push('reconnect')
      }
    const ledgerMatches =
      rows.length === usage.attempts &&
      rows.every(
        (r) =>
          r.provider === 'cloudflare' &&
          r.model === gate.provider.model &&
          r.feature === 'commentary' &&
          !r.recovery,
      ) &&
      rows.reduce((n, r) => n + Number(r.input_tokens), 0) === usage.input &&
      rows.reduce((n, r) => n + Number(r.output_tokens), 0) === usage.output
    const verified =
      live.passed &&
      end === count &&
      commits.length === count &&
      measured.length === 50 &&
      gaps.every((x) => x > 0 && x <= 3000) &&
      !socketErrors &&
      !writerErrors &&
      !errors.length &&
      ledgerMatches &&
      !mismatched &&
      !duplicates &&
      !missingLines &&
      distinct.size === events.length &&
      events.length === ready.length &&
      ready.length === count &&
      usage.attempts === count &&
      !usage.unknown &&
      !usage.stopped &&
      outcomes.ok === count &&
      linesAt.length === count * 50 &&
      (!mock || mockHits === count)
    const report = {
      mode,
      verified,
      committed: end,
      expected: count,
      elapsedMs: end ? times[end]! - times[1]! : 0,
      limits: ceiling,
      usage,
      realAttempts: mock ? 0 : usage.attempts,
      mockHits,
      skippedClaims,
      ledgerMatches,
      outcomes,
      peakRollingRpm: Math.max(0, ...rows.map((r) => r.rpm)),
      rateLimited: outcomes.rate ?? 0,
      failedAttempts: usage.attempts - (outcomes.ok ?? 0),
      cooldownSeconds: rows
        .map((r) => r.retry_seconds)
        .filter(Boolean)
        .map((s) => (Number.isFinite(s) ? s : 'indefinite')),
      validated: ready.length,
      missing: end - ready.length,
      terminalFailures: ledger.filter((x) => x.commentaryStatus === 'failed').length,
      publications: events.length,
      duplicatePublications: events.length - distinct.size,
      duplicateClientLines: duplicates,
      missingClientLines: missingLines,
      mismatched,
      queue: { peak, oldest, final: queue },
      providerMs: latency,
      commitToReadyMs: distribution(completeMs),
      commitToClientLineMs: distribution(linesAt),
      repetition: quality(ledger.map((b) => b.commentary)),
      live: live.report,
      persistedMs: distribution(gaps),
      writerErrors,
      socketErrors,
      errors,
      reconnect: { clients: rejoins.length, replayed, ms: distribution(rejoins) },
      database: { driverAndWorker: { connections, busy, waiting, acquireMs }, hubs: pressureByHub },
      examples: ready
        .filter(
          (b, i, all) =>
            i < 3 ||
            i === all.findIndex((x) => x.isWicket) ||
            i === all.findIndex((x) => x.extrasType) ||
            i === all.findIndex((x) => x.boundaryType),
        )
        .map(
          ({
            seq,
            innings,
            overs,
            batter,
            bowler,
            runsBat,
            totalRuns,
            extrasType,
            wicketType,
            dismissedPlayer,
            boundaryType,
            freeHit,
            score,
            after,
            overEnded,
            commentary,
          }) => ({
            seq,
            innings,
            overs,
            batter,
            bowler,
            runsBat,
            totalRuns,
            extrasType,
            wicketType,
            dismissedPlayer,
            boundaryType,
            freeHit,
            runs: score.runs,
            wickets: score.wickets,
            nextStriker: after?.striker,
            overEnded,
            commentary,
          }),
        ),
    }
    process.stdout.write('GraniteReport ' + JSON.stringify(report) + '\n')
    if (!verified) process.exitCode = 1
  } finally {
    clearTimeout(timer)
    cancel()
    await Promise.allSettled([...jobs, monitor])
    lock?.release(true)
    await link.close()
    await pool.end()
    await c.close()
  }
}
main().catch(() => {
  console.error(
    'Endurance refused or interrupted. Check opt-in, test services and local prerequisites.',
  )
  process.exitCode = 1
})
