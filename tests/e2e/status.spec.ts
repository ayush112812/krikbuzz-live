import { expect, test } from '@playwright/test'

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
  const status = page.getByRole('status')
  await expect(status).toContainText('Checking server')
  await expect(page.getByRole('button', { name: 'Checking…' })).toBeDisabled()
  release()
  await expect(status).toContainText('Server unavailable')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Retry' })).toBeFocused()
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
  await expect(page.getByRole('status')).toContainText('Server unavailable')
})
