import { expect } from '@playwright/test'
import { test } from '../browser-server.js'

test('a phone can retry a failed check with the keyboard and reach the real API', async ({
  page,
}) => {
  let release!: () => void
  const waiting = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(
    '**/api/health',
    async (route) => {
      await waiting
      await route.fulfill({ status: 503, json: { error: 'Unavailable' } })
    },
    { times: 1 },
  )
  await page.goto('/')
  await page.getByRole('button', { name: 'Account', exact: true }).click()
  const account = page.getByRole('dialog')
  await expect(account.getByText('Server diagnostics')).toHaveCount(0)
  await expect(account.getByText('Check again')).toHaveCount(0)
  await page.keyboard.press('Escape')
  const footer = page.getByRole('contentinfo')
  await page.getByText('Server diagnostics').click()
  const status = footer.getByRole('status')
  await expect(status).toContainText('Checking server')
  await expect(page.getByRole('button', { name: 'Checking…' })).toBeDisabled()
  release()
  await expect(status).toContainText('Server unavailable')
  await page.keyboard.press('Tab')
  await expect(footer.getByRole('button', { name: 'Retry', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(status).toContainText('Server online')
  await expect(page.getByRole('button', { name: 'Check again' })).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
})

test('a 200 with the wrong body is not healthy', async ({ page }) => {
  await page.route('**/api/health', (route) =>
    route.fulfill({ json: { status: 'ok', extra: true } }),
  )
  await page.goto('/')
  await page.getByText('Server diagnostics').click()
  await expect(page.getByRole('contentinfo').getByRole('status')).toContainText(
    'Server unavailable',
  )
})
