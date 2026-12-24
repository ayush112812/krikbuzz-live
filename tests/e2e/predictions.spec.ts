import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import { authResponse, type Bucket } from '@krikbuzz/shared'
import { test } from '../browser-server.js'

const url = '/api/matches/demo/'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function enter(page: Page) {
  await page.goto('/')
  await button(page, 'Predict').click()
  await button(page, 'Log in to predict').click()
  await button(page, 'Sign up').click()
  await page.getByLabel('Display name').fill('Mira')
  await page.getByLabel('Email address').fill(randomUUID() + '@example.com')
  await page.getByLabel('Password', { exact: true }).fill(randomUUID())
  await button(page, 'Create account').click()
  await expect(page.getByRole('heading', { name: 'Welcome, Mira' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByText('You · Unranked')).toBeVisible()
}
async function other(page: Page, name: string, bucket: Bucket) {
  const signup = await page.request.post('/api/auth/signup', {
    data: {
      name,
      email: randomUUID() + '@example.com',
      password: randomUUID(),
    },
  })
  expect(signup.status()).toBe(201)
  const { token } = authResponse.parse(await signup.json())
  const res = await page.request.post(url + 'predictions', {
    headers: { authorization: 'Bearer ' + token },
    data: { innings: 1, over: 2, bucket },
  })
  expect(res.status()).toBe(201)
}

test('submits once by keyboard, locks and scores an over, then checks responsive ranks', async ({
  page,
  play,
}) => {
  await play()
  await enter(page)
  await expect(page.getByText(/No scores yet/)).toBeVisible()
  const radios = page.getByRole('radio')
  await expect(radios).toHaveCount(3)
  await radios.first().focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(radios.last()).toBeChecked()
  let count = 0
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/predictions', async (route) => {
    count++
    expect(route.request().postDataJSON()).toEqual({ innings: 1, over: 2, bucket: '11+' })
    expect(await route.request().headerValue('x-game-id')).toBe('1')
    await held
    await route.continue()
  })
  await page.keyboard.press('Tab')
  await expect(button(page, 'Confirm prediction')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(button(page, 'Submitting…')).toBeDisabled()
  await page.keyboard.press('Enter')
  release()
  await expect(page.getByText(/11\+ runs locked in/)).toBeVisible()
  expect(count).toBe(1)
  await expect(radios.last()).toBeDisabled()
  await button(page, 'Live').click()
  await button(page, 'Predict').click()
  await expect(page.getByText(/11\+ runs locked in/)).toBeVisible()
  await other(page, 'Arjun', '6-10')
  await other(page, 'Nila', '0-5')
  await other(page, 'Ravi', '6-10')
  await play(11)
  await expect(page.getByText('You · Rank 1 · 10 pts')).toBeVisible()
  await expect(page.getByText('You picked 11+ · 11 runs scored')).toBeVisible()
  await expect(page.getByText('+10 pts')).toBeVisible()
  const board = page.getByRole('table', { name: 'Game 1 leaderboard' })
  await expect(board.locator('tbody tr td:first-child')).toHaveText(['1', '2', '2', '4'])
  await page.locator('.bucket').nth(1).click()
  await expect(radios.nth(1)).toBeChecked()
  for (const [width, height] of [
    [320, 700],
    [360, 740],
    [390, 844],
    [768, 1024],
    [1366, 900],
  ] as const) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => window.scrollTo(0, 0))
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    expect(
      await page
        .locator('.predict-panel, .bucket, .standings th, .standings td, .match-nav')
        .evaluateAll((nodes) => nodes.every((el) => el.scrollWidth <= el.clientWidth + 1)),
    ).toBe(true)
    await page.screenshot({ path: '.cache/predict-' + width + '.png', fullPage: true })
  }
  await play()
  await expect(radios.nth(1)).not.toBeChecked()
  await button(page, 'Live').click()
  await expect(
    page.getByRole('list', { name: 'Recent deliveries' }).getByRole('listitem').first(),
  ).toHaveAttribute('value', '13')
})

test('guest receives ranks over the socket, retries a failed read and reconciles after offline replay', async ({
  page,
  play,
  context,
}) => {
  await play()
  await other(page, 'Sam', '6-10')
  let reads = 0
  await page.route('**/leaderboard', async (route) => {
    if (++reads === 1) await route.fulfill({ status: 503, json: { error: 'Unavailable' } })
    else await route.continue()
  })
  await page.goto('/')
  await button(page, 'Predict').click()
  await expect(page.getByRole('alert')).toContainText('Couldn’t refresh picks and ranks')
  expect(reads).toBe(1)
  await button(page, 'Retry').click()
  await expect(page.getByText(/No scores yet/)).toBeVisible()
  await play(11)
  await expect(page.getByRole('row', { name: '1 Sam 3' })).toBeVisible()
  expect(reads).toBe(2)
  await context.setOffline(true)
  await expect(page.getByText(/Updates paused/)).toBeVisible()
  await play(2)
  await context.setOffline(false)
  await expect.poll(() => reads).toBeGreaterThan(2)
  await expect(page.getByRole('row', { name: '1 Sam 3' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Runs in over 4?' })).toBeVisible()
})

test('recovers a duplicate and clears private picks on expired auth', async ({ page, play }) => {
  await play()
  await enter(page)
  await page.route(
    '**/predictions',
    async (route) => {
      const response = await route.fetch()
      expect(response.status()).toBe(201)
      await route.continue()
    },
    { times: 1 },
  )
  await page.locator('.bucket').first().click()
  await button(page, 'Confirm prediction').click()
  await expect(page.getByRole('alert')).toContainText('already picked')
  await expect(page.getByText(/0-5 runs locked in/)).toBeVisible()
  await play(6)
  await expect(page.getByRole('heading', { name: 'Runs in over 3?' })).toBeVisible()
  await page.locator('.bucket').first().click()
  await page.route('**/predictions', (route) =>
    route.fulfill({ status: 401, json: { error: 'Expired' } }),
  )
  await button(page, 'Confirm prediction').click()
  await expect(button(page, 'Log in to predict')).toBeVisible()
  await expect(page.getByText(/runs locked in/)).toHaveCount(0)
  await button(page, 'Log in to predict').click()
  await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible()
})

test('disables stale picks and reads a missed result without resubmitting', async ({
  page,
  play,
  context,
}) => {
  await play()
  await enter(page)
  let sends = 0
  page.on('request', (request) => {
    if (request.url().endsWith('/predictions')) sends++
  })
  await page.locator('.bucket').nth(1).click()
  await button(page, 'Confirm prediction').click()
  await expect(page.getByText(/6-10 runs locked in/)).toBeVisible()
  await play(6)
  await page.locator('.bucket').first().click()
  await expect(button(page, 'Confirm prediction')).toBeEnabled()
  await context.setOffline(true)
  await expect(button(page, 'Confirm prediction')).toBeDisabled()
  await expect(page.getByText(/Updates paused/)).toBeVisible()
  await play(6)
  await context.setOffline(false)
  await expect(page.getByText('You · Rank 1 · 3 pts')).toBeVisible()
  await expect(page.getByText('You picked 6-10 · 11 runs scored')).toBeVisible()
  await expect(button(page, 'Confirm prediction')).toBeDisabled()
  expect(sends).toBe(1)
})

test('locks over twenty and reopens with the next innings', async ({ page, play }) => {
  await play(121)
  await page.goto('/')
  await button(page, 'Predict').click()
  await expect(page.getByRole('heading', { name: 'Predictions locked' })).toBeVisible()
  await expect(page.getByRole('radio')).toHaveCount(0)
  await play(5)
  await expect(page.getByRole('heading', { name: 'Runs in over 1?' })).toBeVisible()
  await expect(page.getByText('Game 1 · Innings 2 · Hills')).toBeVisible()
})

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => (resolve = done))
  return { promise, resolve }
}

async function choose(page: Page, index: number) {
  await page.locator('.bucket').nth(index).click()
  await button(page, 'Confirm prediction').click()
}

test('an older settlement read cannot erase a later successful pick at the same delivery', async ({
  page,
  play,
}) => {
  await enter(page)
  await choose(page, 2)
  await expect(page.getByText(/11\+ runs locked in/)).toBeVisible()
  await play()
  await expect(page.getByRole('heading', { name: 'Runs in over 2?' })).toBeVisible()
  const submit = gate()
  const captured = gate()
  const refresh = gate()
  await page.route('**/predictions', async (route) => {
    await submit.promise
    await route.continue()
  })
  await page.route(
    '**/leaderboard',
    async (route) => {
      const response = await route.fetch()
      expect((await response.json()).through).toBe(6)
      captured.resolve()
      await refresh.promise
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  await choose(page, 1)
  await expect(button(page, 'Submitting…')).toBeDisabled()
  await play(5)
  await captured.promise
  submit.resolve()
  await expect(page.getByText(/6-10 runs locked in/)).toBeVisible()
  refresh.resolve()
  await expect(page.getByText('+0 pts')).toBeVisible()
  await expect(page.getByText('You · Rank 1 · 0 pts')).toBeVisible()
  await expect(page.getByText(/6-10 runs locked in/)).toBeVisible()
  await expect(button(page, 'Confirm prediction')).toHaveCount(0)
  await expect(page.getByRole('radio').nth(1)).toBeDisabled()
})

test('a late confirmation cannot undo the settlement received after reconnect', async ({
  page,
  play,
  context,
}) => {
  await enter(page)
  const saved = gate()
  const release = gate()
  await page.route('**/predictions', async (route) => {
    const response = await route.fetch()
    expect(response.status()).toBe(201)
    saved.resolve()
    await release.promise
    await route.fulfill({ response })
  })
  await choose(page, 0)
  await saved.promise
  await context.setOffline(true)
  await expect(page.getByText(/Updates paused/)).toBeVisible()
  await play(6)
  await context.setOffline(false)
  await expect(page.getByText('+10 pts')).toBeVisible()
  // Don't let an unnecessary third read hide a regression to pending.
  await page.route('**/leaderboard', (route) => route.fulfill({ status: 503 }))
  release.resolve()
  await expect(button(page, 'Confirm prediction')).toBeVisible()
  await expect(page.getByText(/runs locked in/)).toHaveCount(0)
  await expect(page.getByText('+10 pts')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Runs in over 2?' })).toBeVisible()
  await expect(button(page, 'Confirm prediction')).toBeDisabled()
})

test('changing accounts discards pending private responses', async ({ page }) => {
  await enter(page)
  const saved = gate()
  const release = gate()
  await page.route(
    '**/predictions',
    async (route) => {
      const response = await route.fetch()
      expect(response.status()).toBe(201)
      saved.resolve()
      await release.promise
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  await choose(page, 0)
  await saved.promise
  await button(page, 'Account').click()
  await button(page, 'Log out').click()
  await button(page, 'Sign up').click()
  await page.getByLabel('Display name').fill('Asha')
  await page.getByLabel('Email address').fill(randomUUID() + '@example.com')
  await page.getByLabel('Password', { exact: true }).fill(randomUUID())
  await button(page, 'Create account').click()
  await expect(page.getByRole('heading', { name: 'Welcome, Asha' })).toBeVisible()
  await page.keyboard.press('Escape')
  release.resolve()
  await choose(page, 2)
  await expect(page.getByText(/11\+ runs locked in/)).toBeVisible()
  await expect(page.getByText(/0-5 runs locked in/)).toHaveCount(0)
})

test.describe('short chase', () => {
  test.use({ seed: 53 })
  test('shows the final result and void pick without reopening the old game', async ({
    page,
    play,
  }) => {
    await play(99)
    await enter(page)
    await choose(page, 1)
    await expect(page.getByText(/6-10 runs locked in/)).toBeVisible()
    await play()
    await expect(page.getByRole('heading', { name: 'Runs in over 8?' })).toBeVisible()
    await choose(page, 0)
    await expect(page.getByText(/0-5 runs locked in/)).toBeVisible()
    await play()
    await expect(page.getByText('You picked 6-10 · 7 runs scored')).toBeVisible()
    await expect(page.getByText('+10 pts')).toBeVisible()
    await expect(
      page.getByText(/Game 1 · Innings 2 · Over 8 never started. Pick void./),
    ).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Runs in over 1?' })).toBeVisible()
    await expect(page.getByText('You · Unranked')).toBeVisible()
    await expect(page.getByRole('radio').first()).not.toBeChecked()
  })
})
