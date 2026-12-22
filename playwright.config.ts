import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:4312'
export default defineConfig({
  testDir: './tests/e2e',
  use: {
    baseURL,
    viewport: { width: 360, height: 740 },
    ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}),
  },
  webServer: [
    {
      command: 'node --import tsx server/src/main.ts',
      env: { PORT: '4311' },
      url: 'http://127.0.0.1:4311/api/health',
    },
    { command: 'npm run dev:client -- --port 4312', env: { PORT: '4311' }, url: baseURL },
  ],
})
