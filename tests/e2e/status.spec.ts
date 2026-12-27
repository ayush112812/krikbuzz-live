import { expect } from '@playwright/test'
import { test } from '../browser-server.js'
import { hold } from '../moderation/fixture.js'

test('a reachable API cannot mark a disconnected or replaying feed live', async ({
  page,
  play,
}) => {
  const held = hold(),
    retried = hold(),
    resume = hold()
  let checks = 0
  page.on('request', (req) => {
    if (req.url().endsWith('/api/health')) checks++
  })
  const cursors: number[] = []
  await page.routeWebSocket(/\/ws\?/, (socket) => {
    const since = Number(new URL(socket.url()).searchParams.get('since'))
    const attempt = cursors.push(since)
    const server = socket.connectToServer()
    server.onMessage(async (frame) => {
      const event = JSON.parse(frame.toString())
      if (attempt === 1 && event.type === 'ball') {
        await socket.close()
        return
      }
      if (attempt === 2 && event.type === 'ready') {
        held.resolve()
        return
      }
      if (attempt === 3 && event.type === 'ready') {
        retried.resolve()
        await resume.promise
      }
      socket.send(frame)
    })
  })
  await play()
  await page.goto('/')
  const status = page.getByLabel('Match connection')
  await expect(status).toHaveText('Live')
  const footer = page.getByRole('contentinfo')
  await expect(footer.locator('details')).not.toHaveAttribute('open', '')
  expect(checks).toBe(0)
  await play()
  try {
    await held.promise
    await expect(page.locator('.notice')).toHaveCount(1)
    await expect(page.locator('.notice')).toContainText('Submissions paused')
    await expect(page.locator('.live')).toHaveCount(0)
    await footer.getByText('Connection details').press('Enter')
    await expect(footer.getByRole('status')).toHaveText('API responding')
    await expect(status).not.toHaveText('Live')
    const retry = page.getByRole('button', { name: 'Retry now' })
    await expect(retry).toHaveCount(1)
    await expect(page.locator('.delivery').first()).toHaveAttribute('value', '2')
    await retry.press('Enter')
    await retried.promise
    await expect(status).not.toHaveText('Live')
    expect(checks).toBe(1)
  } finally {
    resume.resolve()
  }
  await expect(status).toHaveText('Live')
  await expect(page.locator('.notice')).toHaveCount(0)
  expect(cursors).toEqual([1, 1, 2])
  await expect(page.locator('.delivery').first()).toHaveAttribute('value', '2')
})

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
  await expect(account.getByText('Connection details')).toHaveCount(0)
  await expect(account.getByText('Check API again')).toHaveCount(0)
  await account.getByRole('button', { name: 'Sign up' }).click()
  await expect(account.getByText('Connection details')).toHaveCount(0)
  await page.keyboard.press('Escape')
  const footer = page.getByRole('contentinfo')
  await page.getByText('Connection details').click()
  const status = footer.getByRole('status')
  await expect(status).toContainText('Checking API')
  await expect(page.getByRole('button', { name: 'Checking…' })).toBeDisabled()
  release()
  await expect(status).toContainText('API check failed')
  await page.keyboard.press('Tab')
  await expect(footer.getByRole('button', { name: 'Check API again', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(status).toContainText('API responding')
  await expect(page.getByRole('button', { name: 'Check API again' })).toBeEnabled()
  for (const width of [320, 360, 390, 412, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await footer.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(width)
  }
})

test('a 200 with the wrong body is not healthy', async ({ page }) => {
  await page.route('**/api/health', (route) =>
    route.fulfill({ json: { status: 'ok', extra: true } }),
  )
  await page.goto('/')
  await page.getByText('Connection details').click()
  await expect(page.getByRole('contentinfo').getByRole('status')).toContainText('API check failed')
})
