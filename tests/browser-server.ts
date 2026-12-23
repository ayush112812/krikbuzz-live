import { expect, test as base } from '@playwright/test'
import { createApp } from '../server/src/app.js'
import { createStorage } from '../server/src/storage.js'
import { advanceMatch, intervalMs } from '../server/src/writer.js'
import { fixture } from './fixture.js'
import { isolatedMatch } from './match-fixture.js'

// The browser runs through the real Vite proxy. Only the test process controls delivery timing.
export const test = base.extend<{ seed: number; play: (count?: number) => Promise<void> }>({
  seed: [1, { option: true }],
  play: [
    async ({ baseURL, seed }, use) => {
      if (!baseURL || new URL(baseURL).hostname !== '127.0.0.1') throw new Error('Loopback only')
      const match = await isolatedMatch(seed)
      const app = createApp({ ...createStorage(fixture), db: match.db }, false)
      try {
        await app.listen({ host: '127.0.0.1', port: fixture.port })
        let clock = Date.now()
        await use(async (count = 1) => {
          for (let i = 0; i < count; i++) {
            clock += intervalMs
            const result = await advanceMatch(match.db, 'demo', 'auto', new Date(clock))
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
