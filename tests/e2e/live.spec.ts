import { expect, type Page } from '@playwright/test'
import { test } from '../browser-server.js'

function feed(page: Page) {
  return page.getByRole('list', { name: 'Recent deliveries' }).getByRole('listitem')
}

function status(page: Page) {
  return page.getByRole('status', { name: 'Match connection' })
}

async function sequence(page: Page, end: number, size = Math.min(end, 24)) {
  const list = feed(page)
  await expect(list.first()).toHaveAttribute('value', String(end))
  await expect(list).toHaveCount(size)
  expect(
    await list.evaluateAll((rows) => rows.map((row) => Number(row.getAttribute('value')))),
  ).toEqual(Array.from({ length: size }, (_, index) => end - index))
}

for (const reconnect of [false, true]) {
  test(`keeps the UTF-8 line on its original ball during ${reconnect ? 'replay' : 'live play'}`, async ({
    page,
    play,
    context,
  }) => {
    const line = 'One more for Rao \u2014 Das takes strike.'
    const sockets = watchSockets(page)
    const frames: unknown[] = []
    page.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname !== '/ws') return
      socket.on('framereceived', ({ payload }) => frames.push(JSON.parse(payload.toString())))
    })
    await page.goto('/')
    await expect(status(page)).toHaveText('Waiting')
    if (reconnect) {
      await context.setOffline(true)
      await expect(status(page)).toHaveText('Offline')
      await expect.poll(sockets.active).toBe(0)
    }
    await play(2)
    if (!reconnect) await sequence(page, 2)
    await play(1, 'commentary')
    if (reconnect) await context.setOffline(false)
    await expect(status(page)).toHaveText('Live')
    await sequence(page, 2)
    await expect(feed(page).nth(1)).toContainText(line)
    await expect(feed(page).first()).toContainText('Commentary pending')
    expect(sockets.events).toEqual([1, 2])
    expect(frames).toContainEqual(
      expect.objectContaining({
        type: reconnect ? 'ball' : 'commentary',
        matchId: 'demo',
        seq: 1,
        commentary: line,
      }),
    )
    const response = await page.request.get('/api/matches/demo/balls?since=0')
    expect((await response.json()).balls).toMatchObject([
      { seq: 1, commentary: line },
      { seq: 2, commentary: null },
    ])
  })
}

test('updates a paused row in place and repairs a missed line on reconnect', async ({
  page,
  play,
  context,
}) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await play(8)
  await page.routeWebSocket(/\/ws\?/, (socket) => {
    const upstream = socket.connectToServer()
    upstream.onMessage((frame) => {
      socket.send(frame)
      if (JSON.parse(frame.toString()).type === 'commentary') socket.send(frame)
    })
  })
  await page.goto('/')
  await expect(status(page)).toHaveText('Live')
  const list = page.getByRole('list', { name: 'Recent deliveries' })
  const row = feed(page).first()
  await expect(row).toContainText('Commentary pending')
  await list.evaluate((el) => {
    el.scrollTop = 70
  })
  await expect(page.getByRole('button', { name: 'Show latest' })).toBeVisible()
  const height = await row.evaluate((el) => el.clientHeight)
  const score = page.getByRole('region', { name: 'Score' })
  const initial = await score.innerText()
  await play(8, 'commentary')
  await expect(row).toContainText(/Six off|hits a six|maximum|clears the ropes/)
  expect(await row.evaluate((el) => el.clientHeight)).toBe(height)
  expect(await list.evaluate((el) => el.scrollTop)).toBe(70)
  expect(await score.innerText()).toBe(initial)
  await sequence(page, 8)
  await context.setOffline(true)
  await expect(status(page)).toHaveText('Offline')
  await play(7, 'commentary')
  await play(2)
  await context.setOffline(false)
  await expect(status(page)).toHaveText('Live')
  await sequence(page, 8)
  await expect(feed(page).nth(1)).toContainText('AI commentary.')
  await page.getByRole('button', { name: 'Show latest' }).click()
  await sequence(page, 10)
  await expect(feed(page).nth(3)).toContainText('AI commentary.')
})

test('reconstructs a completed strip on replay and reload, then replaces it on the next ball', async ({
  page,
  play,
  context,
}) => {
  await play(5)
  await page.goto('/')
  await expect(status(page)).toHaveText('Live')
  const meta = page.locator('.over-meta')
  await expect(meta).toContainText('1 ball left')
  await context.setOffline(true)
  await expect(status(page)).toHaveText('Offline')
  await play()
  await context.setOffline(false)
  await sequence(page, 6)
  await expect(meta).toHaveText('Over complete 4 runs')
  const markers = page.locator('.over-row .marker:not(.empty)')
  const strip = await markers.allTextContents()
  await page.reload()
  await expect(status(page)).toHaveText('Live')
  await expect(meta).toHaveText('Over complete 4 runs')
  await expect(markers).toHaveText(strip)
  await play()
  await expect(meta).toHaveText('5 balls left 4 runs')
  await expect(markers).toHaveText(['4'])
})

for (const [seed, label, econ] of [
  [35, '1Wd', '—'],
  [6, '0', '0.00'],
] as const) {
  test.describe('Opening ' + label, () => {
    test.use({ seed })
    test('shows the economy only after a legal delivery', async ({ page, play }) => {
      await play()
      await page.goto('/')
      await expect(status(page)).toHaveText('Live')
      await expect(feed(page).first().locator('.stamp')).toContainText('0.1Inn 1')
      await expect(page.locator('.over-row .marker').first()).toHaveText(label)
      const figures = page.getByRole('table', { name: 'Bowling' })
      await expect(figures.locator('td').last()).toHaveText(econ)
      if (seed === 35) {
        await expect(figures.locator('td').first()).toHaveText('0.0')
        await expect(figures.locator('td').nth(2)).toHaveText('1')
        await expect(feed(page).first()).toContainText('Extra delivery')
        await play()
        await sequence(page, 2)
        await expect(feed(page).first().locator('.stamp')).toContainText('0.1Inn 1')
      } else {
        await expect(page.getByText('Partnership', { exact: false })).toContainText('(1 ball)')
        await page.getByRole('button', { name: 'Scorecard' }).click()
        await page.getByText('Delivery counts').click()
        await expect(page.getByText('1 legal ball · 1 attempt', { exact: false })).toBeVisible()
      }
    })
  })
}

test('returning to the newest edge follows replay, while explicit pause survives Home', async ({
  page,
  play,
  context,
}) => {
  const sockets = watchSockets(page)
  await play(24)
  await page.goto('/')
  await expect(status(page)).toHaveText('Live')
  const list = page.getByRole('list', { name: 'Recent deliveries' })
  const show = page.getByRole('button', { name: 'Show latest' })
  const pause = page.getByRole('button', { name: 'Pause feed' })
  const score = page.getByRole('region', { name: 'Score', exact: true })
  const start = await score.innerText()
  await list.hover()
  await page.mouse.wheel(0, 220)
  await expect(show).toBeVisible()
  await context.setOffline(true)
  await expect(status(page)).toHaveText('Offline')
  await expect.poll(sockets.active).toBe(0)
  await play(7)
  await context.setOffline(false)
  await expect(page.locator('.paused-count')).toContainText('7 new')
  expect(await score.innerText()).not.toBe(start)
  await sequence(page, 24)
  await list.press('Home')
  await expect(pause).toBeVisible()
  await sequence(page, 31)
  await play()
  await sequence(page, 32)
  await pause.click()
  await list.press('End')
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await list.press('Home')
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(0)
  await play()
  await expect(page.locator('.paused-count')).toContainText('1 new')
  await sequence(page, 32)
  await show.click()
  await sequence(page, 33)
  expect(sockets.events).toEqual([25, 26, 27, 28, 29, 30, 31, 32, 33])
})

test.describe('Touch scrolling', () => {
  test.use({ hasTouch: true, viewport: { width: 360, height: 740 } })
  test('a swipe back to the top resumes following', async ({ page, play, context }) => {
    await play(24)
    await page.goto('/')
    await expect(status(page)).toHaveText('Live')
    const list = page.getByRole('list', { name: 'Recent deliveries' })
    await list.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const cdp = await context.newCDPSession(page)
    const box = (await list.boundingBox())!
    async function swipe(distance: number) {
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2 - distance / 2
      for (let i = 0; i <= 10; i++) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: i ? 'touchMove' : 'touchStart',
          touchPoints: [{ x, y: y + (distance * i) / 10 }],
        })
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
    await swipe(-65)
    await expect(page.getByRole('button', { name: 'Show latest' })).toBeVisible()
    await play()
    await expect(page.locator('.paused-count')).toContainText('1 new')
    await swipe(240)
    await expect(page.getByRole('button', { name: 'Pause feed' })).toBeVisible()
    await sequence(page, 25)
    await play()
    await sequence(page, 26)
  })
})

function watchSockets(page: Page) {
  const cursors: number[] = []
  const events: number[] = []
  let active = 0
  let peak = 0
  page.on('websocket', (ws) => {
    const url = new URL(ws.url())
    if (url.pathname !== '/ws') return
    cursors.push(Number(url.searchParams.get('since')))
    peak = Math.max(peak, ++active)
    ws.on('close', () => active--)
    ws.on('framereceived', ({ payload }) => {
      const message = JSON.parse(payload.toString())
      if (message.type === 'ball') events.push(message.seq)
    })
  })
  return { cursors, events, active: () => active, peak: () => peak }
}

test('a guest catches a commit between the HTTP snapshot and WebSocket, then follows play', async ({
  page,
  play,
}) => {
  const sockets = watchSockets(page)
  await play(5)
  await page.route('**/api/matches', async (route) => {
    const response = await route.fetch()
    expect((await response.json()).matches[0].latestSeq).toBe(5)
    await play()
    await route.fulfill({ response })
  })
  await page.goto('/')
  await expect(status(page)).toHaveText('Live')
  await expect(page.getByRole('heading', { name: 'Coast vs Hills' })).toBeVisible()
  const score = page.getByRole('region', { name: 'Score' })
  await expect(score).toContainText('4/0')
  await expect(score).toContainText('1.0 ov')
  await sequence(page, 6)
  await expect(feed(page).first().locator('.stamp')).toContainText('0.6Inn 1')
  await expect(page.locator('.over-row h2')).toHaveText('Over 1')
  await expect(page.locator('.over-meta')).toHaveText('Over complete 4 runs')
  await expect(page.locator('.over-row .marker:not(.empty)')).toHaveCount(6)
  await page.getByRole('button', { name: 'Account' }).focus()
  await play()
  await expect(page.getByRole('button', { name: 'Account' })).toBeFocused()
  await sequence(page, 7)
  await expect(feed(page).first().locator('.stamp')).toContainText('1.1Inn 1')
  await expect(score).toContainText('8/0')
  await expect(score).toContainText('1.1 ov')
  await expect(feed(page).first()).toContainText('Four')
  await expect(page.getByRole('list', { name: 'This over' })).toHaveText('4')
  await play()
  await expect(feed(page).first()).toContainText('Six')
  await expect(page.getByRole('table', { name: 'Batting' })).toContainText('A. Rao')
  await play(4)
  await expect(feed(page).first()).toContainText('leg bye')
  expect(sockets.cursors).toEqual([5])
  expect(sockets.events).toEqual([6, 7, 8, 9, 10, 11, 12])
  expect(sockets.peak()).toBe(1)
})

test('offline keeps the score and catches up across the end of the game', async ({
  page,
  context,
  play,
}) => {
  test.setTimeout(90_000)
  const sockets = watchSockets(page)
  await play(125)
  await page.goto('/')
  await expect(status(page)).toHaveText('Live')
  const score = page.getByRole('region', { name: 'Score' })
  await expect(score).toContainText('Coast')
  await play()
  await expect(score).toContainText('Hills')
  await expect(score).toContainText('Target 159')
  await expect(score).toContainText('0/0')
  await expect(feed(page).first()).toContainText('158/5')
  await expect(feed(page).first().locator('.stamp')).toContainText('19.6Inn 1')
  await expect(page.locator('.over-row .empty')).toHaveCount(6)
  await play(2)
  await expect(feed(page).first()).toContainText('Wicket')
  await expect(score).toContainText('1/1')
  await play(119)
  await sequence(page, 247)
  const before = await score.innerText()
  await context.setOffline(true)
  await expect(status(page)).toHaveText('Offline')
  await expect.poll(sockets.active).toBe(0)
  await play(5)
  expect(await score.innerText()).toBe(before)
  await context.setOffline(false)
  await expect(status(page)).toHaveText('Live')
  await sequence(page, 252, 2)
  await expect(page.locator('.over-row .marker:not(.empty)')).toHaveCount(2)
  await expect(page.getByText('T20 · Game 2')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Previous result' })).toContainText(
    'Coast won by 7 runs',
  )
  await expect(page.getByRole('region', { name: 'Previous result' })).toContainText('151/7')
  await expect(score).toContainText('Coast')
  await expect(score).not.toContainText('Target')
  await play()
  await sequence(page, 253, 3)
  expect(sockets.cursors).toEqual([125, 247])
  expect(sockets.events).toEqual(Array.from({ length: 128 }, (_, i) => i + 126))
  expect(sockets.peak()).toBe(1)
})

for (const [seed, last, result, finalScore] of [
  [53, 101, 'Hills won by 10 wickets', '76/0'],
  [69, 239, 'Tie', '183/10'],
] as const) {
  test.describe(result, () => {
    test.use({ seed })
    test('keeps the final score separate from the next game', async ({ page, play }) => {
      test.setTimeout(90_000)
      await play(last - 1)
      await page.goto('/')
      await expect(status(page)).toHaveText('Live')
      const score = page.getByRole('region', { name: 'Score' })
      await expect(score).toContainText('Target')
      await play()
      const previous = page.getByRole('region', { name: 'Previous result' })
      await expect(previous).toContainText(result)
      await expect(previous).toContainText(finalScore)
      await expect(score).toContainText('0/0')
      await expect(score).not.toContainText('Target')
      await expect(page.getByText('Waiting for the first delivery of game 2.')).toBeVisible()
      await expect(status(page)).toHaveText('Live')
      await play()
      await sequence(page, last + 1, 1)
      await expect(previous).toContainText(finalScore)
    })
  })
}

test('the scoreboard reflows and scrolling holds a stable reading window', async ({
  page,
  play,
}) => {
  test.setTimeout(90_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.name))
  page.on('console', (entry) => {
    if (entry.type() === 'error') errors.push('Console error')
  })
  await play(162)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await expect(status(page)).toHaveText('Live')
  await sequence(page, 162)
  for (const [width, height, label] of [
    [320, 700, 'narrow'],
    [360, 740, 'phone'],
    [390, 844, 'mobile'],
    [768, 1024, 'tablet'],
    [1366, 900, 'desktop'],
  ] as const) {
    await page.setViewportSize({ width, height })
    await expect(page.getByRole('button', { name: 'Account' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    expect(
      await page
        .locator('td, th, .delivery, .match-heading, .over-row, .score-box, header, .figures')
        .evaluateAll((items) => items.every((item) => item.scrollWidth <= item.clientWidth + 1)),
    ).toBe(true)
    await page.screenshot({ path: '.cache/live-' + label + '.png' })
  }
  const list = page.getByRole('list', { name: 'Recent deliveries' })
  await list.focus()
  await page.keyboard.press('PageDown')
  await expect(page.getByText('Feed paused', { exact: false })).toBeVisible()
  await play(2)
  await expect(page.getByText('2 new', { exact: false })).toBeVisible()
  await sequence(page, 162)
  await page.getByRole('button', { name: 'Show latest' }).click()
  await sequence(page, 164)
  expect(errors).toEqual([])
})

test('duplicates are ignored and a gap recovers from the last applied ball', async ({
  page,
  play,
}) => {
  const cursors: number[] = []
  let resume!: () => void
  const paused = new Promise<void>((resolve) => {
    resume = resolve
  })
  await page.routeWebSocket(/\/ws\?/, async (socket) => {
    const since = Number(new URL(socket.url()).searchParams.get('since'))
    cursors.push(since)
    if (since === 2) await paused
    const server = socket.connectToServer()
    server.onMessage((frame) => {
      const { seq } = JSON.parse(frame.toString())
      if (since === 1 && seq === 3) return
      socket.send(frame)
      if (seq === 2) socket.send(frame)
    })
  })
  await play()
  await page.goto('/')
  await expect(status(page)).toHaveText('Live')
  await play(3)
  try {
    await expect(status(page)).toHaveText('Reconnecting')
    await sequence(page, 2)
  } finally {
    resume()
  }
  await sequence(page, 4)
  await expect(status(page)).toHaveText('Live')
  expect(cursors).toEqual([1, 2])
})

test('the server can reject an impossible cursor and require a new snapshot', async ({
  page,
  play,
}) => {
  const sockets = watchSockets(page)
  await play(3)
  await page.route(
    '**/api/matches',
    async (route) => {
      const response = await route.fetch()
      const json = await response.json()
      json.matches[0].latestSeq = 100
      await route.fulfill({ response, json })
    },
    { times: 1 },
  )
  await page.goto('/')
  await expect(status(page)).toHaveText('Live')
  expect(sockets.cursors).toEqual([100, 3])
  await play()
  await sequence(page, 4)
})

test('a stale snapshot stays marked delayed until play resumes', async ({ page, play }) => {
  await play(2)
  await page.route('**/api/matches', async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    json.matches[0].lastBallAt = new Date(0).toISOString()
    await route.fulfill({ response, json })
  })
  await page.goto('/')
  await expect(status(page)).toHaveText('Delayed')
  await play()
  await expect(status(page)).toHaveText('Live')
  await sequence(page, 3)
})

async function verifyScore(page: Page) {
  await expect(status(page)).toHaveText('Live')
  const response = await page.request.get('/api/matches')
  const [match] = (await response.json()).matches
  const score = page.getByRole('region', { name: 'Score' })
  await expect(score.locator('.score')).toHaveText(match.runs + '/' + match.wickets)
  await expect(score).toContainText(match.overs + ' ov')
  await expect(page.getByRole('table', { name: 'Batting' })).toContainText(match.striker)
  await expect(page.getByRole('table', { name: 'Bowling' })).toContainText(match.bowler)
  await sequence(page, match.latestSeq, match.recentBalls.length)
}

for (const [start, legacy, modern] of [
  [251, 1, 1],
  [5, 1, 0],
  [110, 32, 0],
  [247, 4, 1],
] as const) {
  test('verifies the entire legacy replay after ' + start, async ({ page, play }) => {
    test.setTimeout(90000)
    const sockets = watchSockets(page)
    await play(start)
    let snapshots = 0
    await page.route('**/api/matches', async (route) => {
      const response = await route.fetch()
      if (++snapshots === 1) {
        await play(legacy, 'legacy')
        await play(modern)
      }
      await route.fulfill({ response })
    })
    await page.goto('/')
    await verifyScore(page)
    if (start === 247)
      await expect(page.getByRole('region', { name: 'Previous result' })).toContainText('151/7')
    if (start === 110)
      await expect(page.getByRole('region', { name: 'Score' })).toContainText('Target 159')
    const ledger = await (await page.request.get('/api/matches/demo/balls?since=' + start)).json()
    expect(ledger.balls).toHaveLength(legacy + modern)
    expect(ledger.balls.filter((b: { after?: unknown }) => !b.after)).toHaveLength(legacy)
    expect(sockets.events).toEqual(Array.from({ length: legacy + modern }, (_, i) => start + i + 1))
    await play()
    await verifyScore(page)
    expect(sockets.cursors).toEqual([start])
    expect(sockets.peak()).toBe(1)
    expect(snapshots).toBe(2)
  })
}

test('keeps the last coherent score while a new live ball overtakes a legacy refresh', async ({
  page,
  play,
}) => {
  const sockets = watchSockets(page)
  await play()
  await page.goto('/')
  await expect(status(page)).toHaveText('Live')
  const score = page.getByRole('region', { name: 'Score' })
  const before = await score.innerText()
  let release!: () => void
  const waiting = new Promise<void>((resolve) => (release = resolve))
  await page.route(
    '**/api/matches',
    async (route) => {
      const response = await route.fetch()
      await play()
      await waiting
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  await play(1, 'legacy')
  try {
    await expect.poll(() => sockets.events).toEqual([2, 3])
    await expect(status(page)).toHaveText('Recovering')
    expect(await score.innerText()).toBe(before)
  } finally {
    release()
  }
  await verifyScore(page)
  await play()
  await verifyScore(page)
  expect(sockets.cursors).toEqual([1])
})

test('a recovery snapshot cannot jump a missing socket delivery', async ({ page, play }) => {
  const sockets = watchSockets(page)
  let release!: () => void
  const blocked = new Promise<void>((resolve) => (release = resolve))
  await page.routeWebSocket(/\/ws\?/, (socket) => {
    const server = socket.connectToServer()
    server.onMessage(async (frame) => {
      if (JSON.parse(frame.toString()).seq === 3) await blocked
      socket.send(frame)
    })
  })
  await play()
  await page.goto('/')
  await expect(status(page)).toHaveText('Live')
  await page.route(
    '**/api/matches',
    async (route) => {
      await play()
      await route.continue()
    },
    { times: 1 },
  )
  const refreshed = page.waitForResponse('**/api/matches')
  await play(1, 'legacy')
  try {
    expect((await (await refreshed).json()).matches[0].latestSeq).toBe(3)
    await expect(status(page)).toHaveText('Recovering')
    await sequence(page, 1)
  } finally {
    release()
  }
  await verifyScore(page)
  expect(sockets.cursors).toEqual([1])
})

test('replays from the applied cursor after a failed legacy snapshot', async ({ page, play }) => {
  const sockets = watchSockets(page)
  await play()
  await page.goto('/')
  await expect(status(page)).toHaveText('Live')
  await page.route('**/api/matches', (route) => route.fulfill({ status: 503 }), { times: 1 })
  await play(1, 'legacy')
  await expect.poll(() => sockets.cursors).toEqual([1, 1])
  await verifyScore(page)
  await play()
  await verifyScore(page)
  expect(sockets.events).toEqual([2, 2, 3])
  expect(sockets.peak()).toBe(1)
})

test('ignores a stale legacy response after disconnect and a newer subscription', async ({
  page,
  context,
  play,
}) => {
  const sockets = watchSockets(page)
  await play()
  await page.goto('/')
  await expect(status(page)).toHaveText('Live')
  // Hold a completed HTTP response after the network request is no longer abortable.
  await page.evaluate(() => {
    const fetch = window.fetch.bind(window)
    window.fetch = async (...args) => {
      const response = await fetch(...args)
      if (args[0] === '/api/matches') {
        window.fetch = fetch
        const data = await response.json()
        response.json = async () => {
          document.body.dataset.held = 'yes'
          await new Promise<void>((resolve) =>
            window.addEventListener('release', () => resolve(), { once: true }),
          )
          return data
        }
      }
      return response
    }
  })
  await play(1, 'legacy')
  await expect(page.locator('body')).toHaveAttribute('data-held', 'yes')
  await context.setOffline(true)
  await expect(status(page)).toHaveText('Offline')
  await expect.poll(sockets.active).toBe(0)
  await play(2)
  await context.setOffline(false)
  await verifyScore(page)
  await page.evaluate(() => window.dispatchEvent(new Event('release')))
  await sequence(page, 4)
  await play()
  await verifyScore(page)
  expect(sockets.cursors).toEqual([1, 1])
  expect(sockets.peak()).toBe(1)
})

test('waits for the first ball, detects an empty stall across reconnects and resumes', async ({
  page,
  play,
}) => {
  const sockets = watchSockets(page)
  await page.clock.install()
  await page.goto('/')
  await expect(status(page)).toHaveText('Waiting')
  await expect(page.getByText('Waiting for the first delivery', { exact: false })).toBeVisible()
  await page.clock.fastForward(11000)
  await expect(status(page)).toHaveText('Delayed')
  await page.clock.fastForward(600)
  await expect.poll(() => sockets.cursors.length).toBeGreaterThan(1)
  await expect(status(page)).toHaveText('Delayed')
  await play(2)
  await sequence(page, 2)
  await expect(status(page)).toHaveText('Live')
})

test('the first ball starts live play and a later stall keeps its score', async ({
  page,
  play,
}) => {
  await page.clock.install()
  await page.goto('/')
  await expect(status(page)).toHaveText('Waiting')
  await play()
  await expect(status(page)).toHaveText('Live')
  await page.clock.fastForward(11000)
  await expect(status(page)).toHaveText('Delayed')
  await sequence(page, 1)
  await play()
  await verifyScore(page)
})
