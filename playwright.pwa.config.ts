import { defineConfig } from '@playwright/test'
import base from './playwright.config.js'

export default defineConfig({
  ...base,
  testDir: './tests/pwa',
  timeout: 90000,
  webServer: [],
})
