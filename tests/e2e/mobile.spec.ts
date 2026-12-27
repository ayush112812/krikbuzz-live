import { expect, test, type Page } from '@playwright/test'
import {
  dot,
  one,
  two,
  four,
  six,
  wide,
  noBall,
  wicket,
  match,
  openMatch,
  overThree,
} from '../mobile.js'

test.use({ hasTouch: true })

const sizes = [
  [320, 100],
  [360, 100],
  [390, 100],
  [412, 100],
  [1280, 100],
  [320, 125],
  [390, 150],
] as const
async function resize(page: Page, width: number, scale: number) {
  await page.setViewportSize({ width, height: 850 })
  await page.evaluate((n) => {
    document.documentElement.style.fontSize = n + '%'
  }, scale)
}

async function layout(page: Page, count: number) {
  for (const [width, scale] of sizes) {
    await resize(page, width, scale)
    const strip = page.locator('.over-row')
    const measured = await strip.evaluate((el) => {
      const bounds = el.getBoundingClientRect()
      const rows = new Map<number, DOMRect[]>()
      let clipped = false
      for (const item of el.querySelectorAll('.marker')) {
        const box = item.getBoundingClientRect()
        const y = Math.round(box.top)
        const row = rows.get(y) ?? []
        if (
          box.left < bounds.left ||
          box.right > bounds.right ||
          box.left < (row.at(-1)?.right ?? 0) ||
          item.scrollWidth > item.clientWidth + 1 ||
          box.bottom > bounds.bottom
        )
          clipped = true
        row.push(box)
        rows.set(y, row)
      }
      const positions = [...rows.values()]
      return {
        width: document.documentElement.scrollWidth,
        clipped,
        counts: positions.map((r) => r.length),
        starts: positions.map((r) => Math.round(r[0]!.left)),
      }
    })
    if ((scale === 100 && [320, 360, 1280].includes(width)) || scale === 150)
      await strip.screenshot({
        path: '.cache/mobile/over-' + count + '-' + width + '-' + scale + '.png',
        animations: 'disabled',
      })
    const info = JSON.stringify({ viewport: width, scale, ...measured })
    expect.soft(measured.width, info).toBe(width)
    expect.soft(measured.clipped, info).toBe(false)
    expect.soft(new Set(measured.starts).size, info).toBe(1)
    expect.soft(Math.min(...measured.counts), info).toBeGreaterThan(1)
    expect
      .soft(Math.max(...measured.counts) - Math.min(...measured.counts), info)
      .toBeLessThanOrEqual(1)
    if (scale === 100 && width >= 360 && count <= 8)
      expect.soft(measured.counts, info).toEqual([count])
  }
  await resize(page, 360, 100)
}

test('keeps all eight positions through the end of over 12 and locks on the next wide', async ({
  page,
}) => {
  const prior = [...Array(22).fill(four), one, ...Array(4).fill(wicket), ...Array(39).fill(dot)]
  const events = [...prior, four, noBall, wide, two, dot, one]
  const snapshot = match(112, 26001, events)
  const send = await openMatch(page, snapshot)
  const over = page.locator('.over-row')
  const outcomes = over.locator('[role=img]')
  await expect(page.locator('.score-line')).toContainText('98/4')
  await expect(page.locator('.score-line')).toContainText('11.4 ov')
  await expect(over.locator('h2')).toHaveText('Over 12')
  await expect(outcomes).toHaveText(['4', '1Nb', '1Wd', '2', '0', '1'])
  await expect(over.locator('.empty')).toHaveCount(2)
  await expect(over.locator('.over-meta')).toHaveText('2 balls left 9 runs')
  await page.screenshot({ path: '.cache/mobile/game-112.png', animations: 'disabled' })
  send(match(112, 26001, [...events, six]))
  await expect(over.locator('.empty')).toHaveCount(1)
  const complete = match(112, 26001, [...events, six, dot])
  send(complete)
  await expect(over.locator('.over-meta')).toHaveText('Over complete 15 runs')
  await expect(outcomes).toHaveText(['4', '1Nb', '1Wd', '2', '0', '1', '6', '0'])
  await expect(page.locator('.score-line')).toContainText('104/4')
  await expect(page.locator('.score-line')).toContainText('12.0 ov')
  await expect(page.locator('main > [aria-live]')).toContainText('104 for 4 after 12.0 overs')
  expect(complete.predictionWindow?.over).toBe(13)
  await layout(page, 8)
  const next = match(112, 26001, [...events, six, dot, wide])
  send(next)
  await expect(over.locator('h2')).toHaveText('Over 13')
  await expect(outcomes).toHaveText(['1Wd'])
  await expect(over.locator('.empty')).toHaveCount(6)
  await expect(page.locator('.score-line')).toContainText('105/4')
  await expect(page.locator('.delivery .stamp').first()).toContainText('12.1')
  expect(next.predictionWindow?.over).toBe(14)
})

test('explains a five-run no-ball and retains the legal slots and free hit', async ({ page }) => {
  const events = overThree.slice(0, -2)
  const send = await openMatch(page, match(118, 28177, events))
  const strip = page.locator('.over-row')
  await expect(strip).toContainText('Free hit')
  send(match(118, 28177, [...events, six]))
  await expect(strip).not.toContainText('Free hit')
  send(match(118, 28177, [...events, six, wicket]))
  await expect(page.locator('.score-line')).toContainText('46/1')
  await expect(page.locator('.score-line')).toContainText('2.5 ov')
  await expect(strip.locator('h2')).toHaveText('Over 3')
  await expect(strip.locator('[role=img]')).toHaveText(['2', '1', '1', '5Nb', '6', 'W'])
  await expect(strip.locator('.empty')).toHaveCount(1)
  await expect(strip.locator('.over-meta')).toHaveText('1 ball left 15 runs')
  await page.screenshot({ path: '.cache/mobile/game-118.png', animations: 'disabled' })
  await expect(strip.getByRole('img', { name: '5 runs on a no-ball' })).toHaveText('5Nb')
})

for (const events of [
  [dot, one, two, dot, dot, six],
  [wide, noBall, one, wide, dot, two, noBall, dot, one, dot],
]) {
  test('balances a completed over with ' + events.length + ' attempts', async ({ page }) => {
    await openMatch(page, match(112, 26100, events))
    await expect(page.locator('.over-row [role=img]')).toHaveCount(events.length)
    await layout(page, events.length)
  })
}

test('keeps previous-game evidence paired when two claims use the same review range', async ({
  page,
}) => {
  const recap = {
    matchId: 'demo',
    type: 'innings_summary',
    status: 'ready',
    gameId: 119,
    innings: 1,
    battingTeam: 'Coast',
    runs: 154,
    wickets: 4,
    overs: '20.0',
    finalSeq: 28550,
    summary: 'Coast finished on 154 for 4.',
    highlights: [
      { text: 'A. Rao led the batting for Coast.', from: 28426, through: 28550 },
      { text: 'R. Soni took two wickets for Hills.', from: 28426, through: 28550 },
      { text: 'R. Joshi and V. Menon added 36 runs.', from: 28519, through: 28550 },
    ],
  }
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/')) requests.push(new URL(r.url()).pathname)
  })
  const current = {
    ...recap,
    gameId: 120,
    runs: 2,
    wickets: 0,
    finalSeq: 28800,
    summary: 'Coast finished on two runs.',
    highlights: [
      { text: 'A wide added a run.', from: 28799, through: 28799 },
      { text: 'A single finished the innings.', from: 28800, through: 28800 },
      { text: 'Coast lost no wickets.', from: 28680, through: 28800 },
    ],
  }
  await page.route('**/api/matches/demo/summaries', (route) =>
    route.fulfill({ json: { summaries: [current, recap] } }),
  )
  await openMatch(page, match(120, 28680, [...Array(119).fill(dot), wide, one]))
  await page.getByRole('button', { name: 'Scorecard' }).tap()
  const latest = page.getByRole('article').filter({ hasText: 'Game 120' })
  await latest.getByRole('button', { name: 'Evidence for highlight 1' }).tap()
  const first = latest.getByRole('group', { name: 'Highlight 1' })
  const second = latest.getByRole('group', { name: 'Highlight 2' })
  await expect(first).toContainText('#28799 · 19.6 (extra delivery)')
  await expect(second).toContainText('#28800 · 19.6')
  await expect(second).not.toContainText('extra delivery')
  await page.getByText('Previous games').press('Enter')
  const article = page.getByRole('article').filter({ hasText: 'Game 119' })
  const proof = article.locator('details')
  const toggle = proof.locator('summary')
  await expect(toggle).toHaveText('Delivery evidence')
  await expect(proof).not.toHaveAttribute('open', '')
  await toggle.press('Enter')
  await expect(proof).toContainText('#28550')
  await proof.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await proof.screenshot({ path: '.cache/mobile/recap.png', animations: 'disabled' })
  await expect(proof).not.toContainText('19.6')
  await expect(proof).not.toContainText('#28800')
  await expect(proof).toContainText('Game 119 · Innings 1')
  await expect(proof).toContainText('Final delivery')
  const readCount = requests.length
  for (const [index, h] of recap.highlights.entries()) {
    const row = proof.getByRole('group', { name: 'Highlight ' + (index + 1), exact: true })
    const range = '#' + h.from + '–#' + h.through
    await expect(row).toContainText(h.text)
    await expect(row).toContainText(range)
    await toggle.press('Enter')
    await article
      .getByRole('button', { name: 'Evidence for highlight ' + (index + 1) })
      .press('Enter')
    await expect(row).toBeFocused()
    await expect(row).toBeInViewport()
    expect((await row.boundingBox())!.y).toBeGreaterThanOrEqual(
      await page.locator('.strip').evaluate((el) => el.getBoundingClientRect().bottom),
    )
    await expect(row).toContainText(range)
    await expect(proof).toContainText('Game 119 · Innings 1')
  }
  for (const [w, s] of sizes) {
    await resize(page, w, s)
    expect(await proof.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    expect(
      await proof
        .locator('b')
        .evaluateAll((ids) => ids.every((id) => id.getClientRects().length === 1)),
    ).toBe(true)
  }
  expect(requests).toHaveLength(readCount)
})
