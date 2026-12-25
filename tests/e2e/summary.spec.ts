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
  expect(text).toContain('#')
  await play(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.reload()
  await page.getByText('Innings recaps').click()
  await expect(list.getByRole('listitem')).toHaveCount(3)
  expect(await list.innerText()).toBe(text)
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
