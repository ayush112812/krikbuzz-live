import { CheckpointError } from './checkpoint.js'
import { type advanceMatch, intervalMs } from './writer.js'
import { CommitUnconfirmed } from './transaction.js'

function waitForTick(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
  })
}

function failureReason(
  error: unknown,
):
  | 'invalid-checkpoint'
  | 'database-unavailable'
  | 'commit-failed'
  | 'commit-unconfirmed'
  | 'database-timeout' {
  if (error instanceof CheckpointError) return 'invalid-checkpoint'
  if (error instanceof CommitUnconfirmed) return 'commit-unconfirmed'
  const cause = error instanceof Error && error.cause ? error.cause : error
  if (
    cause instanceof Error &&
    (cause.message === 'Query read timeout' ||
      ('code' in cause && ['55P03', '57014'].includes(String(cause.code))))
  )
    return 'database-timeout'
  if (
    cause instanceof Error &&
    'code' in cause &&
    /^(ECONNREFUSED|ECONNRESET|ETIMEDOUT|08...|57P0[123]|28P01)$/.test(String(cause.code))
  )
    return 'database-unavailable'
  return 'commit-failed'
}

// The database determines eligibility. The local timer only decides when to ask again.
export async function runSimulator(
  advance: () => ReturnType<typeof advanceMatch>,
  signal: AbortSignal,
) {
  let latestSeq: number | null = null
  let lastBallAt: Date | null = null
  let lastCommit = 0
  let failures = 0
  function report(event: string, details?: Record<string, unknown>) {
    console.log(JSON.stringify({ simulator: event, latestSeq, lastBallAt, ...details }))
  }

  report('started', { intervalMs })
  try {
    while (!signal.aborted) {
      const started = performance.now()
      let wait: number
      const result = await advance().catch((error: unknown) => ({
        kind: failureReason(error),
        section: error instanceof CheckpointError ? error.section : undefined,
      }))
      if (result.kind === 'committed' || result.kind === 'waiting') {
        const now = performance.now()
        if (result.kind === 'committed') {
          const gapMs = latestSeq === result.seq - 1 ? now - lastCommit : null
          const first = latestSeq === null
          latestSeq = result.seq
          lastBallAt = result.at
          lastCommit = now
          if (result.delayMs > 3000 - intervalMs || (gapMs !== null && gapMs > 3000))
            report('delayed', {
              delayMs: result.delayMs,
              gapMs,
              attemptMs: now - started,
              lockReadMs: result.lockReadMs,
            })
          else if (first || latestSeq % 12 === 0) report('progress', { delayMs: result.delayMs })
        }
        if (failures) report('recovered', { failures })
        failures = 0
        // Subtract transaction time. An early wake-up just reads the persisted deadline again.
        wait = Math.min(intervalMs, Math.max(1, Math.ceil(result.waitMs - (now - started))))
      } else {
        failures++
        wait = Math.min(intervalMs, 250 * 2 ** Math.min(failures - 1, 4))
        if (failures === 1 || failures % 12 === 0)
          report('retry', {
            reason: result.kind,
            attemptMs: performance.now() - started,
            ...('section' in result && { section: result.section }),
            failures,
            retryMs: wait,
          })
      }

      // Cancel the idle wait on shutdown, but always drain an in-flight transaction first.
      if (!signal.aborted) await waitForTick(wait, signal)
    }
  } finally {
    report('stopped')
  }
}
