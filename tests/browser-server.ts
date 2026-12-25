import { expect, test as base } from '@playwright/test'
import { sql } from 'drizzle-orm'
import { matchTransaction } from '../server/src/transaction.js'
import { createApp } from '../server/src/app.js'
import { advanceMatch, intervalMs } from '../server/src/writer.js'
import { fixture, testStorage } from './fixture.js'
import { fixtureModerator } from './moderation/fixture.js'
import { isolatedMatch } from './match-fixture.js'
import { runOne } from '../server/src/commentary.js'
import { simulated } from './commentary/fake.js'
import { fixtureAsk } from './ask/fixture.js'
import { syntheticWorker } from './ai/summary.js'
import { runSummary } from '../server/src/summary-worker.js'

// The browser runs through the real Vite proxy. Only the test process controls delivery timing.
export const test = base.extend<{
  seed: number
  play: (count?: number, format?: 'legacy' | 'commentary' | 'summary') => Promise<void>
}>({
  seed: [1, { option: true }],
  play: [
    async ({ baseURL, seed }, use) => {
      if (!baseURL || new URL(baseURL).hostname !== '127.0.0.1') throw new Error('Loopback only')
      const match = await isolatedMatch(seed)
      const app = createApp(
        await testStorage(match.schema),
        false,
        undefined,
        undefined,
        fixtureModerator(),
        undefined,
        fixtureAsk(),
      )
      try {
        await app.listen({ host: '127.0.0.1', port: fixture.port })
        let clock = Date.now()
        await use(async (count = 1, format) => {
          if (format === 'summary') {
            expect(
              await runSummary(match.db, syntheticWorker(), new AbortController().signal),
            ).toBe('ready')
            return
          }
          if (format === 'commentary') {
            expect(
              (await runOne(match.db, simulated(), new AbortController().signal, undefined, count))
                .kind,
            ).toBe('ready')
            return
          }
          for (let i = 0; i < count; i++) {
            clock += intervalMs
            // Create the older wire format before the fixture commits and notifies viewers.
            const result =
              format === 'legacy'
                ? await matchTransaction(match.db, async (tx) => {
                    const step = await advanceMatch(tx, 'demo', 'auto', new Date(clock))
                    if (step.kind === 'committed')
                      await tx.execute(
                        sql`update balls set score_after=score_after-'after' where match_id='demo' and seq=${step.seq}`,
                      )
                    return step
                  })
                : await advanceMatch(match.db, 'demo', 'auto', new Date(clock))
            expect(result.kind).toBe('committed')
          }
        })
      } finally {
        try {
          await app.close()
        } finally {
          await match.close()
        }
      }
    },
    { auto: true },
  ],
})
