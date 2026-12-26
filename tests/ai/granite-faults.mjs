import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
for (const [mode, outcome] of Object.entries({
  locked: 'ok',
  invalid: 'invalid',
  'no-usage': 'invalid',
  rate: 'rate',
  interrupt: 'cancelled',
  slow: 'ok',
  duplicate: 'ok',
})) {
  const child = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'tests/ai/granite-run.ts', '--mock'],
    {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 95000,
      env: { ...process.env, GRANITE_FIXTURE: mode },
    },
  )
  const line = child.stdout.split('\n').find((x) => x.startsWith('GraniteReport '))
  assert(line, mode + ' failed before reporting')
  const r = JSON.parse(line.slice(14))
  const success = outcome === 'ok'
  console.log({
    mode,
    attempts: r.usage.attempts,
    outcomes: r.outcomes,
    validated: r.validated,
    receipts: r.live.actual,
    peak: r.persistedMs.max,
    errors: r.errors,
  })
  assert.equal(r.realAttempts, 0)
  assert.equal(r.mockHits, success ? 4 : 1)
  if (mode === 'locked') assert(r.skippedClaims >= 4)
  assert.equal(r.outcomes[outcome], r.mockHits)
  assert.equal(r.verified, success)
  assert.equal(child.status, success ? 0 : 1)
  assert.equal(r.validated, success ? 4 : 0)
  assert(r.ledgerMatches && r.errors.length === 0 && r.socketErrors === 0)
  assert.equal(r.live.actual, 200)
  assert.equal(
    r.live.missing +
      r.live.duplicates +
      r.live.outOfOrder +
      r.live.invalid +
      r.live.atLeastOneSecond,
    0,
  )
  assert(r.persistedMs.max <= 3000 && r.persistedMs.min > 0)
  assert.equal(r.duplicatePublications + r.duplicateClientLines, 0)
  if (mode === 'rate') assert(r.cooldownSeconds[0] >= 119)
  if (mode === 'slow') assert(r.providerMs.min >= 3400)
  if (mode === 'no-usage') assert.equal(r.usage.unknown, 1)
}
