import { expect, type Page } from '@playwright/test'
import { test } from '../browser-server.js'
import { mockSpeech, speech, verifySpeechMock } from '../speech.js'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const mic = (page: Page) => button(page, 'Use microphone')
const field = (page: Page) => page.getByLabel('Your question')
const submit = (page: Page) => button(page, 'Ask question')
const counts = (page: Page) => page.evaluate(() => window.speechTest.counts)
async function openAsk(page: Page, mode?: Parameters<typeof mockSpeech>[1]) {
  await mockSpeech(page, mode)
  const posts: unknown[] = []
  page.on('request', (req) => {
    if (req.method() === 'POST') posts.push([new URL(req.url()).pathname, req.postDataJSON()])
  })
  await page.goto('/')
  if (mode !== 'absent') await verifySpeechMock(page)
  await button(page, 'Ask').press('Enter')
  await expect(page.getByLabel('Match connection')).toHaveText('Live')
  return posts
}

for (const mode of ['standard', 'prefixed'] as const) {
  test(
    mode + ' voice only fills the draft and submits the reviewed text against the latest score',
    async ({ page, play }) => {
      await play(4)
      const posts = await openAsk(page, mode)
      await expect(mic(page)).toHaveAccessibleDescription(/may send audio.*edit the words/)
      await mic(page).focus()
      expect((await counts(page)).starts).toBe(0)
      await page.keyboard.press('Enter')
      await expect(page.getByText(/Listening for one/)).toBeVisible()
      for (const width of [320, 390, 1366]) {
        await page.setViewportSize({ width, height: 740 })
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        )
        for (const name of ['Stop', 'Cancel'])
          expect((await button(page, name).boundingBox())!.height).toBeGreaterThanOrEqual(44)
      }
      await speech(page, 'interim', 'Who is')
      await expect(field(page)).toHaveValue('')
      await play(3)
      await expect(page.getByLabel('Score', { exact: true })).toContainText('8/0')
      await button(page, 'Stop').press('Enter')
      await expect(button(page, 'Stop')).toBeDisabled()
      await speech(page, 'final', 'Who is the top score')
      await speech(page, 'final', 'Repeated notification')
      await speech(page, 'end')
      await expect(field(page)).toHaveValue('Who is the top score')
      await expect(field(page)).toBeFocused()
      await page.keyboard.type('r?')
      expect(await counts(page)).toEqual({ starts: 1, stops: 1, aborts: 1, detached: 1 })
      expect(posts).toEqual([])
      await submit(page).press('Enter')
      const answer = page.getByRole('article')
      await expect(answer).toContainText('Game 1 · Innings 1 · 1.1 ov')
      await expect(answer).toContainText('As of #7')
      const match = (await (await page.request.get('/api/matches')).json()).matches[0]
      expect(match.latestSeq).toBe(7)
      const best = match.scorecard.innings[0].batting.sort(
        (a: { runs: number }, b: { runs: number }) => b.runs - a.runs,
      )[0]
      await expect(answer).toContainText(best.player + ' (' + best.runs + ' runs')
      expect(posts).toEqual([['/api/matches/demo/ask', { question: 'Who is the top scorer?' }]])
      await mic(page).click()
      await speech(page, 'final', 'Who will win?')
      await expect(answer).toContainText('Previous question')
      expect(posts).toHaveLength(1)
      await field(page).press('Enter')
      await expect(answer).toContainText('Outside the match record')
      expect(posts).toHaveLength(2)
    },
  )
}

test('draft recovery, typing, suggestions, repeated taps and queued callbacks never submit', async ({
  page,
  play,
}) => {
  await play()
  const posts = await openAsk(page)
  await field(page).fill('Original draft')
  await mic(page).evaluate((el) => {
    if (el instanceof HTMLButtonElement) {
      el.click()
      el.click()
    }
  })
  expect((await counts(page)).starts).toBe(1)
  await expect(submit(page)).toBeDisabled()
  await field(page).press('Enter')
  await button(page, 'Cancel').press('Enter')
  await speech(page, 'final', 'Too late')
  await expect(field(page)).toHaveValue('Original draft')
  await mic(page).click()
  await speech(page, 'error', 'not-allowed', 0)
  await speech(page, 'final', 'Stale', 0)
  await speech(page, 'final', '<b>Plain text</b>')
  await expect(field(page)).toHaveValue('<b>Plain text</b>')
  await button(page, 'Restore previous draft').click()
  await expect(field(page)).toHaveValue('Original draft')
  await mic(page).click()
  await field(page).fill('Typing takes precedence')
  await speech(page, 'final', 'Ignore this')
  await expect(field(page)).toHaveValue('Typing takes precedence')
  await mic(page).click()
  await button(page, 'Who is the top scorer?').click()
  await speech(page, 'final', 'Late correction')
  await expect(field(page)).toHaveValue('Who is the top scorer?')
  expect((await counts(page)).detached).toBe(4)
  expect(posts).toEqual([])
})

test('service errors, silence and unusable transcripts leave typing available', async ({
  page,
  play,
}) => {
  await play()
  const posts = await openAsk(page)
  await field(page).fill('Draft')
  for (const [event, value, notice] of [
    ['error', 'not-allowed', /denied/],
    ['error', 'audio-capture', /Microphone unavailable/],
    ['error', 'language-not-supported', /support this language/],
    ['error', 'network', /reach the speech service/],
    ['error', 'no-speech', /No speech/],
    ['error', 'unknown', /Voice input is unavailable/],
    ['end', '', /No speech/],
    ['nomatch', '', /No speech/],
    ['final', '   ', /No speech/],
    ['final', '?', /understand the question/],
    ['final', 'A'.repeat(201), /too long/],
  ] as const) {
    await mic(page).click()
    await speech(page, event, value)
    await expect(page.getByText(notice)).toBeVisible()
    await expect(field(page)).toHaveValue('Draft')
    await expect(submit(page)).toBeEnabled()
  }
  expect(posts).toEqual([])
  await field(page).fill('What is the current score?')
  await field(page).press('Enter')
  await expect(page.getByText('As of #1')).toBeVisible()
  expect(posts).toHaveLength(1)
})

for (const mode of ['absent', 'insecure', 'restricted', 'constructor', 'start'] as const) {
  test(mode + ' supports typed questions and suggestions', async ({ page, play }) => {
    await play()
    const posts = await openAsk(page, mode)
    if (mode === 'constructor' || mode === 'start') {
      await mic(page).click()
      await expect(page.getByText(/Voice input is unavailable/)).toBeVisible()
    } else await expect(mic(page)).toHaveCount(0)
    await expect(page.locator('.suggestions button')).toHaveCount(3)
    await button(page, 'What is the current score?').click()
    expect(posts).toEqual([])
    await field(page).press('Enter')
    await expect(page.getByText('As of #1')).toBeVisible()
    expect(posts).toHaveLength(1)
  })
}

test('listening and waiting for final words both time out without restarting', async ({
  page,
  play,
}) => {
  await page.clock.install()
  await play(5)
  const posts = await openAsk(page)
  await mic(page).click()
  await page.clock.fastForward(7500)
  await play(4)
  await expect(page.getByLabel('Score', { exact: true })).toContainText('1.3 ov')
  await page.clock.fastForward(7600)
  await expect(page.getByText(/Listening timed out/)).toBeVisible()
  // Keep play current across the second timer. A stalled stream disables
  // voice independently of the speech service's own timeout.
  const score = page.getByLabel('Score', { exact: true })
  const before = await score.innerText()
  await play(3)
  await expect(score).not.toHaveText(before)
  await mic(page).click()
  await button(page, 'Stop').click()
  await page.clock.fastForward(4100)
  await expect(page.getByText(/Listening timed out/)).toBeVisible()
  await speech(page, 'final', 'Too late')
  await expect(field(page)).toHaveValue('')
  expect(await counts(page)).toEqual({ starts: 2, stops: 1, detached: 2, aborts: 2 })
  expect(posts).toEqual([])
})

test('leaving Ask, hiding the document, page exit and offline replay invalidate recognition', async ({
  page,
  play,
  context,
}) => {
  await play(3)
  const posts = await openAsk(page)
  await mic(page).click()
  await button(page, 'Live').click()
  await button(page, 'Ask').click()
  await speech(page, 'final', 'Late view')
  await mic(page).click()
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    Object.defineProperty(document, 'hidden', { value: false, configurable: true })
  })
  await speech(page, 'final', 'Late tab')
  await mic(page).click()
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await speech(page, 'final', 'Late page')
  await mic(page).click()
  await context.setOffline(true)
  await expect(page.getByLabel('Match connection')).toHaveText('Offline')
  await expect(mic(page)).toHaveCount(0)
  await play(3)
  await context.setOffline(false)
  await expect(page.getByLabel('Match connection')).toHaveText('Live')
  await expect(page.getByLabel('Score', { exact: true })).toContainText('1.0 ov')
  await speech(page, 'final', 'Late offline')
  await expect(field(page)).toHaveValue('')
  expect(await counts(page)).toEqual({ starts: 4, stops: 0, aborts: 4, detached: 4 })
  expect(posts).toEqual([])
})

test.describe('Rollover', () => {
  test.use({ seed: 53 })
  test('discards speech still in flight and requires review of an earlier game draft', async ({
    page,
    play,
  }) => {
    await play(100)
    const posts = await openAsk(page)
    await mic(page).click()
    await speech(page, 'final', 'What is the current score?')
    await expect(field(page)).toHaveValue('What is the current score?')
    await mic(page).click()
    await play()
    await expect(page.getByText(/Game 1 ended/)).toBeVisible()
    await speech(page, 'final', 'Late speech')
    await expect(submit(page)).toBeDisabled()
    await field(page).press('Enter')
    expect(posts).toEqual([])
    await button(page, 'Use for game 2').click()
    await submit(page).click()
    await expect(page.getByRole('article')).toContainText('Game 2 · Innings 1')
    await expect(page.getByText('As of #101')).toBeVisible()
    expect(posts).toEqual([['/api/matches/demo/ask', { question: 'What is the current score?' }]])
  })
})
