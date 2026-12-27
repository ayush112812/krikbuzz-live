import { hold } from '../moderation/fixture.js'
import { expect, type Page } from '@playwright/test'
import { test } from '../browser-server.js'

const path = '**/api/matches/demo/ask'
const question = (page: Page) => page.getByRole('textbox', { name: 'Your question' })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function open(page: Page) {
  await page.goto('/')
  await button(page, 'Ask').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Ask the Match' })).toBeVisible()
  await expect(page.getByLabel('Match connection')).toHaveText('Live')
}
async function ask(page: Page, q: string) {
  await question(page).fill(q)
  await question(page).press('Enter')
}

test('guests can ask by keyboard and inspect pinned evidence as the score advances', async ({
  page,
  play,
}) => {
  await play(4)
  await open(page)
  await button(page, 'What happened on the last delivery?').click()
  await expect(question(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByText(/As of #4/)).toBeVisible()
  await page.getByText('See evidence').press('Enter')
  await expect(page.getByText('Checked #4')).toBeVisible()
  const before = await page.getByLabel('Score', { exact: true }).innerText()
  await play(3)
  await expect(page.getByLabel('Score', { exact: true })).not.toHaveText(before)
  await button(page, 'Live').click()
  await button(page, 'Ask').click()
  await expect(question(page)).toHaveValue('What happened on the last delivery?')
  await expect(page.getByText('Checked #4')).toBeVisible()
  for (const width of [320, 390, 768, 1024]) {
    await page.setViewportSize({ width, height: 740 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    if (width === 390) await page.screenshot({ path: '.cache/ask/answer.png', fullPage: true })
  }
})
test('a delayed first response cannot displace a newer question or cross match IDs', async ({
  page,
  play,
}) => {
  await play(2)
  await open(page)
  const held = hold()
  const release = hold()
  const delivered = hold()
  await page.route(path, async (route) => {
    const question = route.request().postDataJSON().question
    const result = await route.fetch()
    if (question === 'What is the current score?') {
      held.resolve()
      await release.promise
      await route.fulfill({ response: result })
      delivered.resolve()
    } else if (question === 'Who is the top scorer?') {
      await route.fulfill({ json: { ...(await result.json()), matchId: 'elsewhere' } })
    } else await route.fulfill({ response: result })
  })
  await ask(page, 'What is the current score?')
  await held.promise
  await expect(page.getByText('Checking the match record…')).toBeVisible()
  await play()
  await ask(page, 'What happened on the last delivery?')
  await expect(page.getByText(/As of #3/)).toBeVisible()
  release.resolve()
  await delivered.promise
  await expect(page.getByRole('article')).toContainText('What happened on the last delivery?')
  const mismatched = page.waitForResponse((r) => r.url().endsWith('/demo/ask'))
  await ask(page, 'Who is the top scorer?')
  expect(await (await mismatched).json()).toMatchObject({ matchId: 'elsewhere' })
  await expect(page.getByText(/Couldn’t verify/)).toBeVisible()
  await expect(page.getByRole('article')).toHaveCount(0)
})
test('distinguishes refusal, clarification, rate limits, disconnect and retryable outages', async ({
  page,
  play,
  context,
}) => {
  await play()
  await open(page)
  await ask(page, 'Who will win?')
  await expect(page.getByText('Outside the match record')).toBeVisible()
  await ask(page, 'What about him?')
  await expect(page.getByText('A little more detail')).toBeVisible()
  await page.route(
    path,
    (route) => route.fulfill({ status: 429, headers: { 'Retry-After': '1' } }),
    { times: 1 },
  )
  await ask(page, 'What is the current score?')
  await expect(page.getByText(/Question limit reached/)).toBeVisible()
  await page.route(path, (route) => route.fulfill({ status: 503 }), { times: 1 })
  await button(page, 'Retry question').click()
  await expect(page.getByText(/temporarily unavailable/)).toBeVisible()
  await context.setOffline(true)
  await expect(button(page, 'Retry question')).toBeDisabled()
  await context.setOffline(false)
  await expect(question(page)).toHaveValue('What is the current score?')
  await button(page, 'Retry question').click()
  await expect(page.getByText(/As of #1/)).toBeVisible()
})

test('keeps captured rankings separate from edited questions and rejects punctuation locally', async ({
  page,
  play,
}) => {
  await play(90)
  await open(page)
  let posts = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/demo/ask')) posts++
  })
  for (const text of ['?', '！？', '...']) {
    await question(page).fill(text)
    await expect(button(page, 'Ask question')).toBeDisabled()
    await question(page).press('Enter')
  }
  await question(page).fill('कितने रन?')
  await expect(button(page, 'Ask question')).toBeEnabled()
  await ask(page, 'Who is the best batsman?')
  const result = page.getByRole('article')
  await expect(result).toContainText('By runs scored · Leader · P. Das (58 runs from 48 balls)')
  await expect(result).toContainText('Game 1 · Innings 1 · 14.1 ov')
  await question(page).fill('Who is the top bowler?')
  await expect(result).toContainText('Previous question')
  await expect(result).toContainText('Who is the best batsman?')
  expect(posts).toBe(1)
  await question(page).press('Enter')
  await expect(result).toContainText('By wickets taken · Leader · G. Dev')
  await play(9)
  await expect(result).toContainText('As of #90')
  expect(posts).toBe(2)
  await button(page, 'Ask question').click()
  await expect(result).toContainText(/Tied for the lead.*S\. Khan.*G\. Dev/)
  await expect(result).toContainText('As of #99')
  await ask(page, 'Who has taken most catch?')
  await expect(result).toContainText('does not identify individual fielders')
  expect(posts).toBe(4)
})

test('a late reply crossing rollover keeps the submitted question and captured game', async ({
  page,
  play,
}) => {
  test.setTimeout(90000)
  await play(249)
  await open(page)
  const held = hold(),
    release = hold()
  let calls = 0
  await page.route(path, async (route) => {
    calls++
    const response = await route.fetch()
    held.resolve()
    await release.promise
    await route.fulfill({ response })
  })
  await ask(page, 'What is the current score?')
  await held.promise
  await question(page).fill('Who is the best fielder?')
  await expect(page.getByText(/Checking previous question/)).toBeVisible()
  await play(2)
  await expect(page.getByText('T20 · Game 2')).toBeVisible()
  release.resolve()
  const result = page.getByRole('article')
  await expect(result).toContainText(
    /Previous question.*What is the current score.*Game 1 · Innings 2.*As of #249/,
  )
  await expect(question(page)).toHaveValue('Who is the best fielder?')
  expect(calls).toBe(1)
})

test('an invalid plan has a distinct message and retries only on request', async ({
  page,
  play,
}) => {
  await play(1)
  await open(page)
  await page.route(
    path,
    (route) =>
      route.fulfill({
        status: 503,
        headers: { 'X-Ask-Error': 'invalid-plan' },
        json: { error: 'untrusted detail' },
      }),
    { times: 1 },
  )
  await ask(page, 'What is the current score?')
  await expect(page.getByText(/plan could not be verified/)).toBeVisible()
  await expect(page.getByText(/untrusted detail/)).toHaveCount(0)
  await button(page, 'Retry question').click()
  await expect(page.getByText(/As of #1/)).toBeVisible()
})

test('reports unavailable configuration and shared capacity without displaying provider errors', async ({
  page,
  play,
}) => {
  await play()
  await open(page)
  let code = 'ASK_DISABLED'
  await page.route(path, (route) =>
    route.fulfill({ status: 503, json: { code, error: 'internal detail' } }),
  )
  await ask(page, 'What is the current score?')
  await expect(page.getByText(/Ask is disabled/)).toBeVisible()
  code = 'ASK_CAPACITY'
  await button(page, 'Retry question').click()
  await expect(page.getByText(/shared limit/)).toBeVisible()
  await expect(page.getByText('internal detail')).toHaveCount(0)
})
