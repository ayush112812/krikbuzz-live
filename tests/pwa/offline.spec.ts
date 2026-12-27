import { chromium, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { randomUUID, createHash } from 'node:crypto'
import { liveScoreFromSnapshot, matchesResponse } from '@krikbuzz/shared'
import { preview, type PreviewServer } from 'vite'
import { test } from '../browser-server.js'
import { match, openMatch, overThree } from '../mobile.js'
import { hold } from '../moderation/fixture.js'
import { mockSpeech, speech, verifySpeechMock } from '../speech.js'

let server: PreviewServer
let release: 'base' | 'broken' | 'next' = 'base'
const extra = 'export default 2'
const original = readFileSync('client/dist/sw.js', 'utf8')
test.beforeAll(async () => {
  // Serve the production output. Only the upgrade test introduces a second
  // release with a new chunk, initially misrouted to HTML.
  const target = 'http://127.0.0.1:4311'
  server = await preview({
    root: 'client',
    preview: {
      port: 4312,
      host: '127.0.0.1',
      strictPort: true,
      proxy: { '/api': target, '/ws': { target, ws: true } },
    },
    plugins: [
      {
        name: 'release-fixture',
        configurePreviewServer(app) {
          app.middlewares.use((req, res, next) => {
            if (release === 'base') return next()
            if (req.url === '/assets/next.js') {
              res.setHeader(
                'Content-Type',
                release === 'broken' ? 'text/html' : 'application/javascript',
              )
              return res.end(release === 'broken' ? '<html>missing</html>' : extra)
            }
            if (req.url !== '/sw.js') return next()
            const version = createHash('sha256').update(release).digest('hex')
            const integrity = 'sha256-' + createHash('sha256').update(extra).digest('base64')
            res.setHeader('Content-Type', 'application/javascript')
            res.setHeader('Cache-Control', 'no-store')
            res.end(
              original
                .replace(/"version":"[a-f0-9]+"/, '"version":"' + version + '"')
                .replace('"assets":{', '"assets":{"/assets/next.js":"' + integrity + '",'),
            )
          })
        },
      },
    ],
  })
})
test.afterAll(async () => {
  await server?.close()
})

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const connection = (page: Page) => page.getByLabel('Match connection')
async function ready(page: Page) {
  await page.goto('/')
  await expect(connection(page)).toHaveText('Live')
  await expect(page.getByText('Scorecard available offline')).toBeVisible({ timeout: 12000 })
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
}

async function stored(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('krikbuzz')
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    const request = db.transaction('scorecards').objectStore('scorecards').get('demo')
    db.close()
    return new Promise<{ seq: number; savedAt: string; epoch: number }>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  })
}

async function verify(page: Page, seq: number) {
  const response = await page.request.get('/api/matches')
  const [m] = matchesResponse.parse(await response.json()).matches
  expect(m!.latestSeq).toBe(seq)
  await expect.poll(async () => (await stored(page))?.seq).toBe(seq)
  const saved = await stored(page)
  expect(saved).toMatchObject({
    version: 1,
    matchId: 'demo',
    title: m!.title,
    seq,
    cards: m!.scorecard.innings,
    score: liveScoreFromSnapshot(m!),
    previous: m!.previousResult,
    lastBallAt: m!.lastBallAt,
    recent: m!.recentBalls,
  })
  return saved
}
async function both(page: Page) {
  const sheet = page.getByRole('region', { name: 'Full scorecard' })
  const result: string[] = []
  for (const name of [/1st innings/, /2nd innings/]) {
    const tab = sheet.getByRole('button', { name })
    await tab.press('Enter')
    await expect(tab).toBeFocused()
    await expect(tab).toHaveAttribute('aria-pressed', 'true')
    await expect(sheet.getByLabel('Bowling')).toBeVisible()
    await expect(sheet).toContainText('Extras')
    // The desktop layout places recaps beside the card and hides the jump link.
    result.push((await sheet.innerText()).replace('Recaps ↓', '').replace(/\s+/g, ' '))
  }
  await expect(
    page
      .getByLabel('Score', { exact: true })
      .locator('.rates span')
      .filter({ hasText: 'Target 159' }),
  ).toBeVisible()
  return result
}
function observe(page: Page) {
  const cursors: number[] = [],
    balls: number[] = [],
    markers: number[] = []
  page.on('websocket', (socket) => {
    cursors.push(Number(new URL(socket.url()).searchParams.get('since')))
    socket.on('framereceived', ({ payload }) => {
      const frame = JSON.parse(payload.toString())
      if (frame.type === 'ball') balls.push(frame.seq)
      if (frame.type === 'ready') markers.push(frame.through)
    })
  })
  return { cursors, balls, markers }
}
const range = (first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, i) => first + i)

test.describe('saved score notice', () => {
  test.use({ timezoneId: 'Asia/Kolkata' })
  test('groups the local save time with the exact game and cursor offline', async ({
    page,
    context,
  }) => {
    const at = '2026-12-27T12:55:41.000Z'
    await page.clock.setFixedTime(new Date(at))
    await openMatch(page, match(118, 28177, overThree, at))
    await expect(page.getByText('Scorecard available offline')).toBeVisible({ timeout: 12000 })
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    await context.setOffline(true)
    await page.close()
    const tab = await context.newPage()
    expect((await tab.goto('/'))?.fromServiceWorker()).toBe(true)
    await expect(connection(tab)).toHaveText('Offline')
    const notice = tab.locator('.notice')
    await expect(notice.locator('time')).toHaveAttribute('datetime', at)
    await expect(notice.locator('time')).toHaveText(/27 Dec 2026,? 6:25:41 pm/i)
    await expect(notice.locator('b')).toHaveText('Game 118 · #28194')
    await expect(notice.getByRole('status')).toContainText(
      'Retrying automatically. Submissions paused.',
    )
    await expect(tab.locator('.score-line')).toContainText('46/1')
    for (const width of [320, 360, 390, 412, 1280]) {
      await tab.setViewportSize({ width, height: 850 })
      const time = notice.locator('time')
      expect(await time.evaluate((el) => el.getClientRects().length)).toBe(1)
      if (width <= 412) {
        const pos = (await time.boundingBox())!
        expect((await notice.locator('b').boundingBox())!.y).toBeGreaterThanOrEqual(
          pos.y + pos.height,
        )
      }
      if (width === 360) await tab.screenshot({ path: '.cache/mobile/offline-118.png' })
      await tab.evaluate(() => {
        document.documentElement.style.fontSize = '150%'
      })
      expect(await notice.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(width)
      await tab.evaluate(() => {
        document.documentElement.style.fontSize = ''
      })
    }
    await button(tab, 'Retry now').press('Enter')
    await expect(connection(tab)).toHaveText('Offline')
    expect(await stored(tab)).toMatchObject({ seq: 28194, savedAt: at })
  })
})

test('a paused guest saves both innings, launches and reloads offline, then follows the next game', async ({
  page,
  context,
  play,
}) => {
  await play(124)
  await ready(page)
  await button(page, 'Pause feed').click()
  await play(12)
  const saved = await verify(page, 136)
  await expect(page.locator('.delivery').first()).toHaveAttribute('value', '124')
  await button(page, 'Scorecard').click()
  const expected = await both(page)
  expect(expected[0]).toContain('Fall of wickets')
  await context.setOffline(true)
  await page.close()
  const tab = await context.newPage()
  const traffic = observe(tab)
  for (const launch of [true, false]) {
    const response = launch ? await tab.goto('/') : await tab.reload()
    expect(response?.fromServiceWorker()).toBe(true)
    await expect(connection(tab)).toHaveText('Offline')
    await expect(tab.locator('time')).toHaveAttribute('datetime', saved.savedAt)
    await expect(tab.locator('.notice')).toContainText('Game 1 · #136')
    await expect(tab.locator('.live')).toHaveCount(0)
    for (const width of launch ? [320, 360, 390, 412, 1366] : [360]) {
      await tab.setViewportSize({ width, height: 740 })
      expect(await both(tab)).toEqual(expected)
      expect(await tab.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      )
      if (launch && width === 320)
        await tab.screenshot({ path: '.cache/offline-320.png', fullPage: true })
    }
    expect(await stored(tab)).toEqual(saved)
  }
  await play(116)
  await context.setOffline(false)
  await expect(connection(tab)).toHaveText('Live')
  await verify(tab, 252)
  expect(traffic).toEqual({ cursors: [136], balls: range(137, 252), markers: [252] })
  await expect(tab.getByLabel('Previous result')).toContainText('Coast won by 7 runs')
  await play()
  await verify(tab, 253)
})

test('a second disconnect, duplicate and gap resume at the last fully applied cursor', async ({
  page,
  context,
  play,
}) => {
  await play(5)
  await ready(page)
  await context.setOffline(true)
  await page.close()
  await play(125)
  const tab = await context.newPage()
  const cursors: number[] = [],
    delivered: number[] = []
  const gate = hold()
  await tab.routeWebSocket(/\/ws\?/, (socket) => {
    const since = Number(new URL(socket.url()).searchParams.get('since'))
    cursors.push(since)
    const upstream = socket.connectToServer()
    upstream.onMessage((frame) => {
      const { seq } = JSON.parse(frame.toString())
      if (since === 5 && (!seq || seq > 8)) return
      if (since === 8 && seq === 10) return
      if (since === 8 && (!seq || seq > 11)) return
      if (seq) delivered.push(seq)
      socket.send(frame)
      if (seq === 7) socket.send(frame)
      if (since === 5 && seq === 8) gate.resolve()
    })
  })
  await tab.goto('/')
  await expect(connection(tab)).toHaveText('Offline')
  await context.setOffline(false)
  await gate.promise
  await expect.poll(async () => (await stored(tab)).seq).toBe(8)
  await context.setOffline(true)
  await expect(connection(tab)).toHaveText('Offline')
  await context.setOffline(false)
  await expect(connection(tab)).toHaveText('Live')
  await verify(tab, 130)
  expect(cursors).toEqual([5, 8, 9])
  expect(delivered).toEqual([6, 7, 8, 9, 11, ...range(10, 130)])
  await expect(tab.getByLabel('Score', { exact: true })).toContainText('Target 159')
})

test('a legacy frame stays out of storage until the HTTP boundary arrives over the socket', async ({
  page,
  play,
}) => {
  await play(3)
  await ready(page)
  const gate = hold(),
    requested = hold()
  await page.route(
    '**/api/matches',
    async (route) => {
      await play()
      const response = await route.fetch()
      requested.resolve()
      await gate.promise
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  await play(1, 'legacy')
  await requested.promise
  try {
    await expect(connection(page)).toHaveText('Recovering')
    expect((await stored(page)).seq).toBe(3)
  } finally {
    gate.resolve()
  }
  await expect(connection(page)).toHaveText('Live')
  await verify(page, 5)
})

test('a stale tab cannot move storage backwards, even after a confirmed reset', async ({
  page,
  context,
  play,
}) => {
  await play(3)
  await ready(page)
  const initial = await (await page.request.get('/api/matches')).json()
  const old = await context.newPage()
  const held: (() => void)[] = []
  await old.routeWebSocket(/\/ws\?/, (socket) => {
    const upstream = socket.connectToServer()
    upstream.onMessage((frame) => {
      if (JSON.parse(frame.toString()).type === 'ball') held.push(() => socket.send(frame))
      else socket.send(frame)
    })
  })
  await ready(old)
  await play(5)
  const newest = await verify(page, 8)
  await expect.poll(() => held.length).toBe(5)
  held.shift()!()
  await expect(old.locator('.delivery').first()).toHaveAttribute('value', '4')
  await expect(old.getByText('Available offline')).toHaveCount(0)
  expect(await stored(old)).toEqual(newest)
  // Replay the earlier snapshot as a restored server. Only its explicit
  // future-cursor rejection can authorize the backwards move.
  const cursors: number[] = []
  await page.route('**/api/matches', (route) => route.fulfill({ json: initial }))
  await page.routeWebSocket(/\/ws\?/, (socket) => {
    const since = Number(new URL(socket.url()).searchParams.get('since'))
    cursors.push(since)
    if (since === 8) return socket.close({ code: 4409 })
    socket.send(JSON.stringify({ type: 'ready', matchId: 'demo', through: 3 }))
  })
  await page.reload()
  await expect.poll(async () => (await stored(page)).seq).toBe(3)
  expect(cursors).toEqual([8, 3])
  for (const send of held) send()
  await expect(old.locator('.delivery').first()).toHaveAttribute('value', '8')
  await old.waitForTimeout(200)
  expect(await stored(old)).toMatchObject({ seq: 3, epoch: 1 })
})

test('empty, incompatible and damaged records never invent a score', async ({
  page,
  context,
  play,
}) => {
  await play(4)
  await ready(page)
  const saved = await stored(page)
  for (const value of [
    null,
    { ...saved, version: 99 },
    { ...saved, seq: 5 },
    { ...saved, cards: [] },
  ]) {
    await page.evaluate(async (item) => {
      const open = indexedDB.open('krikbuzz')
      await new Promise<void>((resolve) => {
        open.onsuccess = () => {
          const tx = open.result.transaction('scorecards', 'readwrite')
          const cards = tx.objectStore('scorecards')
          if (item) cards.put(item, 'demo')
          else cards.clear()
          tx.oncomplete = () => resolve()
          open.result.close()
        }
      })
    }, value)
    await context.setOffline(true)
    await page.reload()
    await expect(page.getByText(/No saved scorecard/)).toBeVisible()
    await expect(page.getByLabel('Score', { exact: true })).toHaveCount(0)
    await context.setOffline(false)
    await expect(connection(page)).toHaveText('Live')
    await verify(page, 4)
  }
})

for (const failure of ['unavailable', 'quota', 'unsupported', 'late read']) {
  test('online play survives ' + failure, async ({ page, play }) => {
    await page.addInitScript((mode) => {
      if (mode === 'unsupported')
        Object.defineProperty(navigator, 'serviceWorker', { value: undefined })
      if (mode === 'unavailable')
        Object.defineProperty(window, 'indexedDB', {
          get() {
            throw new DOMException('blocked', 'SecurityError')
          },
        })
      if (mode === 'quota')
        IDBObjectStore.prototype.put = () => {
          throw new DOMException('full', 'QuotaExceededError')
        }
      if (mode === 'late read') {
        const open = indexedDB.open.bind(indexedDB)
        indexedDB.open = (...args) => {
          const request = open(...args)
          request.addEventListener(
            'success',
            (event) => {
              event.stopImmediatePropagation()
              setTimeout(() => request.onsuccess?.call(request, event), 2200)
            },
            { once: true },
          )
          return request
        }
      }
    }, failure)
    await play(1)
    await page.goto('/')
    await expect(connection(page)).toHaveText('Live')
    await play(2)
    await expect(page.locator('.delivery').first()).toHaveAttribute('value', '3')
    if (failure === 'late read') await page.waitForTimeout(1200)
    await expect(page.getByText('Available offline')).toHaveCount(0)
    await expect(page.locator('.delivery').first()).toHaveAttribute('value', '3')
    await button(page, 'Ask').click()
    await page.getByLabel('Your question').fill('Who is the top scorer?')
    await expect(button(page, 'Ask question')).toBeEnabled()
  })
}

test('no private cache entries, guest leakage or automatic submissions', async ({
  page,
  context,
  play,
}) => {
  const marker = 'Private' + randomUUID().slice(0, 8)
  await mockSpeech(page)
  const email = marker + '@example.com'
  const password = randomUUID()
  const posts: string[] = []
  context.on('request', (req) => {
    if (req.method() === 'POST') posts.push(new URL(req.url()).pathname)
  })
  await play(2)
  await ready(page)
  await button(page, 'Account').click()
  await button(page, 'Sign up').click()
  await page.getByLabel('Display name').fill(marker)
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  const response = page.waitForResponse((r) => r.url().endsWith('/signup'))
  await button(page, 'Create account').click()
  const { token } = await (await response).json()
  await expect(button(page, 'Log out')).toBeVisible()
  await page.keyboard.press('Escape')
  await button(page, 'Predict').click()
  const pick = page.getByRole('radio').first()
  await expect(pick).toBeEnabled()
  await pick.press('Space')
  await expect(pick).toBeChecked()
  await button(page, 'Confirm prediction').click()
  await expect(page.getByText(/runs locked in/)).toBeVisible()
  await button(page, 'Chat').click()
  const chat = page.getByLabel('Chat message')
  await chat.fill(marker + ' fan message')
  await button(page, 'Send message').click()
  await expect(page.getByText(marker + ' fan message')).toBeVisible()
  await button(page, 'Ask').click()
  await page.getByLabel('Your question').fill(marker + ' question?')
  await button(page, 'Ask question').click()
  await expect(page.getByRole('article')).toBeVisible()
  await verifySpeechMock(page)
  await button(page, 'Use microphone').click()
  await speech(page, 'final', marker + ' spoken draft')
  await expect(page.getByLabel('Your question')).toHaveValue(marker + ' spoken draft')
  await play()
  await verify(page, 3)
  await context.setOffline(true)
  await expect(connection(page)).toHaveText('Offline')
  await expect(button(page, 'Use microphone')).toHaveCount(0)
  await page.getByLabel('Your question').fill(marker + ' draft')
  await expect(button(page, 'Ask question')).toBeDisabled()
  await page.getByLabel('Your question').press('Enter')
  await button(page, 'Predict').click()
  await expect(button(page, 'Confirm prediction')).toBeDisabled()
  await expect(page.getByText(/Runs in over/)).toHaveCount(0)
  await button(page, 'Chat').click()
  await chat.fill('offline ' + marker)
  await expect(button(page, 'Send message')).toBeDisabled()
  await chat.press('Enter')
  await play()
  await context.setOffline(false)
  await expect(connection(page)).toHaveText('Live')
  await verify(page, 4)
  await expect(chat).toHaveValue('offline ' + marker)
  await context.setOffline(true)
  await expect(connection(page)).toHaveText('Offline')
  await button(page, 'Account').click()
  await button(page, 'Log out').click()
  await expect(button(page, 'Log in')).toBeDisabled()
  await expect(page.getByLabel('Email address')).toBeEditable()
  const audit = await page.evaluate(
    async (markers) => {
      const urls: string[] = []
      const leaks = (data: string) => markers.some((value) => data.includes(value))
      for (const key of await caches.keys()) {
        const cache = await caches.open(key)
        for (const request of await cache.keys()) {
          const response = await cache.match(request)
          urls.push(new URL(request.url).pathname)
          if (
            request.headers.has('authorization') ||
            leaks(request.url) ||
            leaks(await response!.text())
          )
            return false
        }
      }
      const databases = await indexedDB.databases()
      if (databases.length !== 1 || databases[0]?.name !== 'krikbuzz') return false
      const open = indexedDB.open('krikbuzz')
      await new Promise<void>((resolve) => {
        open.onsuccess = () => resolve()
      })
      const db = open.result
      const rows = db.transaction('scorecards').objectStore('scorecards').getAll()
      await new Promise<void>((resolve) => {
        rows.onsuccess = () => resolve()
      })
      db.close()
      const payload = JSON.stringify(rows.result)
      if (
        db.objectStoreNames.length !== 1 ||
        rows.result.length !== 1 ||
        leaks(payload) ||
        /userId|"predictions"|"bucket"/.test(payload)
      )
        return false
      return urls.sort()
    },
    [token, marker, password],
  )
  expect(audit).toEqual(
    Object.keys(
      JSON.parse(original.split('\n')[0]!.slice('const release = '.length)).assets,
    ).sort(),
  )
  await page.close()
  const guest = await context.newPage()
  await guest.goto('/')
  await expect(connection(guest)).toHaveText('Offline')
  await expect(guest.locator('body')).not.toContainText(marker)
  await button(guest, 'Account').click()
  await expect(button(guest, 'Log in')).toBeDisabled()
  await guest.keyboard.press('Escape')
  await context.setOffline(false)
  await expect(connection(guest)).toHaveText('Live')
  await button(guest, 'Predict').click()
  await expect(button(guest, 'Log in to predict')).toBeVisible()
  expect(posts).toEqual([
    '/api/auth/signup',
    '/api/matches/demo/predictions',
    '/api/matches/demo/chat',
    '/api/matches/demo/ask',
  ])
})

test('a failed install retains the shell and a good release waits for old tabs', async ({
  page,
  context,
  play,
}) => {
  await play(3)
  await ready(page)
  const saved = await verify(page, 3)
  const old = await page.evaluate(async () => {
    await caches.open('another-app')
    return (await caches.keys()).find((key) => key.startsWith('krikbuzz-shell-'))
  })
  expect(old).toBeTruthy()
  const upgrade = () =>
    page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready
      const result = new Promise<string>((resolve) =>
        registration.addEventListener(
          'updatefound',
          () => {
            const next = registration.installing!
            next.addEventListener('statechange', () => {
              if (['redundant', 'installed'].includes(next.state)) resolve(next.state)
            })
          },
          { once: true },
        ),
      )
      await registration.update()
      return result
    })
  try {
    release = 'broken'
    expect(await upgrade()).toBe('redundant')
    expect(await page.evaluate(() => caches.keys())).toEqual([old, 'another-app'])
    await context.setOffline(true)
    expect((await page.reload())?.fromServiceWorker()).toBe(true)
    await expect(connection(page)).toHaveText('Offline')
    await context.setOffline(false)
    await expect(connection(page)).toHaveText('Live')
    release = 'next'
    expect(await upgrade()).toBe('installed')
    const keys = await page.evaluate(() => caches.keys())
    expect(keys).toHaveLength(3)
    const hash = keys.find((name) => name !== old && name !== 'another-app')!
    await context.setOffline(true)
    const audit = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready
      const path = document.querySelector('script')!.src
      const probe = (url: string, init?: RequestInit) =>
        fetch(url, init).then(
          (r) => r.ok,
          () => false,
        )
      return [
        registration.waiting?.state,
        await probe(path),
        await probe('/assets/next.js'),
        await probe(path, { headers: { authorization: 'Bearer synthetic' } }),
        await probe(path, { method: 'POST' }),
        await probe('/api/matches'),
        await probe('/ws'),
        await probe('/'),
      ]
    })
    expect(audit).toEqual(['installed', true, false, false, false, false, false, false])
    await play(2)
    await page.close()
    const next = await context.newPage()
    const traffic = observe(next)
    const posts: string[] = []
    next.on('request', (req) => {
      if (req.method() === 'POST') posts.push(new URL(req.url()).pathname)
    })
    await next.goto('/')
    await expect(connection(next)).toHaveText('Offline')
    await expect.poll(() => next.evaluate(() => caches.keys())).toEqual(['another-app', hash])
    expect(await next.evaluate(async () => (await fetch('/assets/next.js')).text())).toBe(extra)
    expect((await next.reload())?.fromServiceWorker()).toBe(true)
    await expect(connection(next)).toHaveText('Offline')
    await expect(next.locator('.notice')).toContainText('Game 1 · #3')
    expect(await stored(next)).toMatchObject({ seq: saved.seq })
    await context.setOffline(false)
    await expect(connection(next)).toHaveText('Live')
    await verify(next, 5)
    expect(traffic.cursors).toEqual([3])
    expect(traffic.balls).toEqual([4, 5])
    expect(posts).toEqual([])
  } finally {
    release = 'base'
  }
})

test('a normal browser profile reopens offline after a full restart', async ({
  play,
  baseURL,
}, info) => {
  const launch = (offline: boolean) =>
    chromium.launchPersistentContext(info.outputPath('guest'), {
      ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}),
      baseURL: baseURL!,
      viewport: { width: 360, height: 740 },
      offline,
    })
  await play(12)
  const online = await launch(false)
  let snapshot
  try {
    const page = await online.newPage()
    await ready(page)
    snapshot = await verify(page, 12)
  } finally {
    await online.close()
  }
  const offline = await launch(true)
  try {
    const page = await offline.newPage()
    expect((await page.goto('/'))?.fromServiceWorker()).toBe(true)
    await expect(connection(page)).toHaveText('Offline')
    await expect(page.getByRole('region', { name: 'Full scorecard' })).toBeVisible()
    expect(await stored(page)).toEqual(snapshot)
  } finally {
    await offline.close()
  }
})
