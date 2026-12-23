import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:4312'
export default defineConfig({
  testDir: './tests/e2e',
  // Each isolated browser fixture owns the API port used by Vite.
  workers: 1,
  use: {
    baseURL,
    viewport: { width: 360, height: 740 },
    ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}),
  },
  webServer: [
    { command: 'npm run dev:client -- --port 4312', env: { PORT: '4311' }, url: baseURL },
  ],
})
