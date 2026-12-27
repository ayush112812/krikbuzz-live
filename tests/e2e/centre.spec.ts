import { expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { test } from '../browser-server.js'
import { hold } from '../moderation/fixture.js'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const score = (page: Page) => page.getByRole('region', { name: 'Score', exact: true })
const latest = (page: Page) =>
  page.getByRole('list', { name: 'Recent deliveries' }).getByRole('listitem').first()

test('two tabs follow one ordered stream each while reading a pinned innings and late recap', async ({
  page,
  context,
  play,
}) => {
  test.setTimeout(90000)
  await play(125)
  const other = await context.newPage()
  const tabs = [page, other]
  const traffic = tabs.map((tab) => {
    const cursors: string[] = []
    let snapshots = 0
    tab.on('websocket', (ws) => {
      const url = new URL(ws.url())
      if (url.pathname === '/ws') cursors.push(url.searchParams.get('since')!)
    })
    tab.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/matches') snapshots++
    })
    return { cursors, snapshots: () => snapshots }
  })
  await Promise.all(tabs.map((tab) => tab.goto('/')))
  for (const tab of tabs) await expect(tab.getByLabel('Match connection')).toHaveText('Live')
  await page.bringToFront()
  await button(page, 'Live').focus()
  await page.keyboard.press('Tab')
  await expect(button(page, 'Scorecard')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Coast batting', exact: true })).toBeVisible()
  await play()
  await expect(latest(other)).toHaveAttribute('value', '126')
  await expect(page.getByRole('heading', { name: 'Hills batting', exact: true })).toBeVisible()
  await page.getByRole('button', { name: /1st innings/ }).press('Enter')
  await expect(page.getByText('158/5 · 20.0 ov · Run rate 7.90')).toBeVisible()
  await page.getByText('Delivery counts').press('Enter')
  await expect(page.getByText('120 legal balls · 126 attempts', { exact: false })).toBeVisible()
  await button(page, 'Recaps ↓').press('Enter')
  await expect(page.getByRole('heading', { name: 'Innings recaps' })).toBeFocused()
  await expect(page.getByText('AI summary pending')).toBeVisible()
  await play(1, 'summary')
  const highlights = page.getByRole('list', { name: 'Three highlights' })
  await expect(highlights.getByRole('listitem')).toHaveCount(3, { timeout: 9000 })
  const completed = await page.getByRole('table', { name: 'Batting' }).innerText()
  await play(4)
  await expect(latest(other)).toHaveAttribute('value', '130')
  const match = (await (await page.request.get('/api/matches')).json()).matches[0]
  expect(match.latestSeq).toBe(130)
  for (const tab of tabs) {
    await expect(score(tab).locator('.score')).toHaveText(match.runs + '/' + match.wickets)
    await expect(score(tab)).toContainText(match.overs + ' ov')
    await expect(score(tab)).toContainText(
      match.runsNeeded + ' runs needed from ' + match.ballsRemaining + ' balls',
    )
  }
  await expect(score(page)).toHaveText((await score(other).textContent())!)
  expect(await page.getByRole('table', { name: 'Batting' }).innerText()).toBe(completed)
  let through = 130
  for (const view of ['Chat', 'Predict', 'Ask', 'Scorecard']) {
    await button(page, view).click()
    await play()
    await expect(latest(other)).toHaveAttribute('value', String(++through))
    await expect(score(page)).toHaveText((await score(other).textContent())!)
  }
  await expect(page.getByRole('heading', { name: 'Coast innings complete' })).toBeVisible()
  await page.getByRole('button', { name: /2nd innings/ }).click()
  await expect(page.getByRole('heading', { name: 'Hills batting', exact: true })).toBeVisible()
  await button(page, 'Live').click()
  await expect(latest(page)).toHaveAttribute('value', '134')
  for (const flow of traffic) {
    expect(flow.cursors).toEqual(['125'])
    expect(flow.snapshots()).toBe(1)
  }
})

test('all five views fit the phone, short landscape, tablet and desktop with long fan text', async ({
  page,
  play,
}) => {
  test.setTimeout(90000)
  await play(136)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await button(page, 'Chat').click()
  await button(page, 'Log in to chat').click()
  await button(page, 'Sign up').click()
  await page.getByLabel('Display name').fill('A'.repeat(80))
  await page.getByLabel('Email address').fill(randomUUID() + '@example.com')
  await page.getByLabel('Password', { exact: true }).fill(randomUUID())
  await button(page, 'Create account').click()
  await expect(page.getByRole('heading', { name: /Welcome,/ })).toBeVisible()
  await page.keyboard.press('Escape')
  const draft = page.getByRole('textbox', { name: 'Chat message' })
  await draft.fill('六 · क्या शॉट था! 🏏' + 'x'.repeat(220))
  await draft.press('Enter')
  await expect(page.locator('.mine p')).toHaveCount(1)
  await draft.fill('Unsent 🏏')
  await button(page, 'Predict').click()
  await expect(page.getByText('You · Unranked')).toBeVisible()
  let count = 136
  for (const [width, height] of [
    [320, 568],
    [360, 640],
    [390, 844],
    [412, 915],
    [768, 1024],
    [1024, 768],
    [1440, 900],
    [667, 320],
    [390, 460],
  ] as const) {
    await page.setViewportSize({ width, height })
    await button(page, 'Predict').click()
    await page.locator('.bucket').nth(1).click()
    for (const name of ['Live', 'Scorecard', 'Ask', 'Predict', 'Chat']) {
      await button(page, name).click()
      await expect(button(page, name)).toHaveAttribute('aria-pressed', 'true')
      await expect(score(page).locator('.score')).toBeInViewport({ ratio: 1 })
      if (name === 'Live')
        await expect(page.locator('.ticker'), width + '×' + height).toBeInViewport({ ratio: 1 })
      if (name === 'Chat') {
        await expect(draft).toHaveValue('Unsent 🏏')
        await expect(draft).toBeInViewport({ ratio: 1 })
      }
      if (name === 'Predict') await expect(page.getByRole('radio').nth(1)).toBeChecked()
      const issues = await page.evaluate(() => {
        const overflow = Array.from(
          document.querySelectorAll(
            'main, .match-nav, .match-nav button, .score-box, .figures, .message, .composer, .recaps, .predict-panel, td, th, .delivery',
          ),
        ).filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
        const controls = Array.from(document.querySelectorAll('.match-nav button'), (b) =>
          b.getBoundingClientRect(),
        )
        return {
          overflow: overflow.map((el) => el.className),
          width: document.documentElement.scrollWidth,
          buttons: controls.every(
            (r, i) =>
              r.height >= 44 &&
              r.width >= 44 &&
              r.x >= (controls[i - 1]?.right ?? 0) &&
              r.right <= innerWidth,
          ),
        }
      })
      expect(issues, name + ' at ' + width + '×' + height).toEqual({
        overflow: [],
        width,
        buttons: true,
      })
    }
    await play()
    const match = (await (await page.request.get('/api/matches')).json()).matches[0]
    expect(match.latestSeq).toBe(++count)
    await expect(score(page)).toContainText(match.overs + ' ov')
  }
  await button(page, 'Live').click()
  await expect(latest(page)).toHaveAttribute('value', '145')
})

test('holds the feed across navigation, reports a failed recap read and retries without losing play', async ({
  page,
  play,
}) => {
  await play(24)
  await page.route('**/api/matches/demo/summaries', (route) => route.fulfill({ status: 503 }), {
    times: 1,
  })
  await page.goto('/')
  const feed = page.getByRole('list', { name: 'Recent deliveries' })
  await feed.evaluate((el) => {
    el.scrollTop = 100
  })
  await expect(button(page, 'Show latest')).toBeVisible()
  await button(page, 'Scorecard').click()
  await expect(page.getByText(/Couldn’t refresh recaps/)).toBeVisible()
  await button(page, 'Retry').click()
  await expect(page.getByText(/Recaps appear/)).toBeVisible()
  await play(3)
  await button(page, 'Live').click()
  await expect(latest(page)).toHaveAttribute('value', '24')
  await expect(page.getByText(/3 new/)).toBeVisible()
  expect(await feed.evaluate((el) => el.scrollTop)).toBe(100)
  await button(page, 'Show latest').press('Enter')
  await expect(latest(page)).toHaveAttribute('value', '27')
})

test('first load offers a keyboard retry after a slow unavailable snapshot', async ({
  page,
  play,
}) => {
  await play(1)
  const gate = hold()
  await page.route(
    '**/api/matches',
    async (route) => {
      await gate.promise
      await route.fulfill({ status: 503 })
    },
    { times: 1 },
  )
  await page.goto('/')
  await expect(page.getByText('Loading scorecard…')).toBeVisible()
  gate.resolve()
  await expect(page.getByText(/Unable to reach/)).toBeVisible()
  await button(page, 'Try again').press('Enter')
  await expect(page.getByLabel('Match connection')).toHaveText('Live')
  await expect(latest(page)).toHaveAttribute('value', '1')
})
