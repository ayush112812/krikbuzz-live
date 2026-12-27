import { expect } from '@playwright/test'
import { test } from '../browser-server.js'

test('opens a completed innings by keyboard, receives three highlights and restores them after refresh', async ({
  page,
  play,
}) => {
  await play(130)
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/')
  await page.getByText('Innings recaps').press('Enter')
  await expect(page.getByText('AI summary pending')).toBeVisible()
  await expect(page.getByLabel('Match connection')).toHaveText('Live')
  await play(1, 'summary')
  const list = page.getByRole('list', { name: 'Three highlights' })
  await expect(list.getByRole('listitem')).toHaveCount(3, { timeout: 9000 })
  const text = await list.innerText()
  const evidence = page.getByText('Delivery evidence').locator('..')
  await page.getByText('Delivery evidence').press('Enter')
  const references = await evidence.innerText()
  expect(references).toContain('Final delivery #126')
  await expect(evidence.getByRole('group')).toHaveCount(3)
  for (const [i, claim] of (await list.locator('li span').allTextContents()).entries()) {
    const source = evidence.getByRole('group').nth(i)
    await expect(source).toContainText(claim)
    await expect(source).toContainText(/#\d+/)
  }
  await play(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.reload()
  await page.getByText('Innings recaps').click()
  await expect(list.getByRole('listitem')).toHaveCount(3)
  expect(await list.innerText()).toBe(text)
  await page.getByText('Delivery evidence').click()
  expect(await evidence.innerText()).toBe(references)
})

test('separates history and moves focus on navigation only', async ({ page, play, context }) => {
  await play(24)
  await page.setViewportSize({ width: 320, height: 720 })
  await page.route('**/api/matches', async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    const match = json.matches[0]
    match.gameId = 6
    match.previousResult = { gameId: 5, result: 'Coast won by 7 runs' }
    await route.fulfill({ response, json })
  })
  let reads = 0
  await page.route('**/api/matches/demo/summaries*', (route) => {
    reads++
    const before = new URL(route.request().url()).searchParams.get('before')
    const summaries = Array.from({ length: before ? 3 : 8 }, (_, i) => {
      const finalSeq = Number(before ?? 12) - 1 - i
      return {
        type: 'innings_summary',
        status: 'pending',
        matchId: 'demo',
        gameId: Math.ceil(finalSeq / 2),
        innings: finalSeq % 2 ? 1 : 2,
        finalSeq,
        battingTeam: finalSeq % 2 ? 'Coast' : 'Hills',
        runs: 1,
        wickets: 0,
        overs: '0.1',
        summary: null,
        highlights: null,
      }
    })
    return route.fulfill({ json: { summaries } })
  })
  await page.goto('/')
  await expect(page.getByLabel('Match connection')).toHaveText('Live')
  await page.getByRole('button', { name: 'Scorecard' }).click()
  await expect(page.getByLabel('Previous result')).toContainText('Previous result · Game 5')
  const articles = page.getByRole('article')
  await expect(articles).toHaveCount(1)
  await expect(articles.first()).toContainText('Game 6 · Innings 1')
  await page.getByText('Previous games').press('Enter')
  await expect(articles).toHaveCount(8)
  await page.getByRole('button', { name: 'Earlier innings' }).press('Enter')
  await expect(articles).toHaveCount(4)
  await expect(articles.nth(1)).toContainText('Game 2 · Innings 1')
  await expect(articles.nth(1)).toBeFocused()
  await expect(articles.nth(1)).toBeInViewport()
  await page.getByRole('button', { name: 'Latest innings' }).press('Enter')
  await expect(articles).toHaveCount(8)
  await expect(articles.first()).toBeFocused()
  await expect(articles.first()).toBeInViewport()
  const earlier = page.getByRole('button', { name: 'Earlier innings' })
  await earlier.focus()
  const history = page.locator('.past-recaps')
  await history.evaluate((el) => {
    el.scrollTop = 120
  })
  const previous = reads
  await context.setOffline(true)
  await expect(page.getByLabel('Match connection')).toHaveText('Offline')
  await context.setOffline(false)
  await expect.poll(() => reads).toBeGreaterThan(previous)
  await expect(articles).toHaveCount(8)
  await expect(earlier).toBeFocused()
  expect(await history.evaluate((el) => el.scrollTop)).toBe(120)
})
test('shows delayed and failed generation without inventing highlights', async ({ page, play }) => {
  await play(2)
  await page.route('**/api/matches/demo/summaries', (route) =>
    route.fulfill({
      json: {
        summaries: ['delayed', 'failed'].map((status, i) => ({
          type: 'innings_summary',
          status,
          matchId: 'demo',
          gameId: 1,
          innings: 2 - i,
          finalSeq: 2 - i,
          battingTeam: i ? 'Coast' : 'Hills',
          runs: 1,
          wickets: 0,
          overs: '0.1',
          summary: null,
          highlights: null,
        })),
      },
    }),
  )
  await page.goto('/')
  await page.getByText('Innings recaps').click()
  await expect(page.getByText(/AI summary delayed/)).toBeVisible()
  await expect(page.getByText(/AI summary unavailable/)).toBeVisible()
  await expect(page.getByRole('list', { name: 'Three highlights' })).toHaveCount(0)
})

test('a recovered scorecard supersedes a stale failed socket event exactly once', async ({
  page,
  play,
}) => {
  await play(130)
  let failed = false
  await page.routeWebSocket(/\/ws\?/, (socket) => {
    const upstream = socket.connectToServer()
    upstream.onMessage((frame) => {
      const msg = JSON.parse(String(frame))
      if (msg.type === 'innings_summary') {
        failed = true
        socket.send(JSON.stringify({ ...msg, status: 'failed', summary: null, highlights: null }))
      } else socket.send(frame)
    })
  })
  await page.goto('/')
  await expect(page.getByLabel('Match connection')).toHaveText('Live')
  await play(1, 'summary')
  await expect.poll(() => failed, { timeout: 9000 }).toBe(true)
  await page.getByText('Innings recaps').click()
  const list = page.getByRole('list', { name: 'Three highlights' })
  await expect(list).toHaveCount(1)
  await expect(list.getByRole('listitem')).toHaveCount(3)
  await expect(page.getByText(/AI summary unavailable/)).toHaveCount(0)
})
