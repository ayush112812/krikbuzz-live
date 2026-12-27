import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import { authResponse } from '@krikbuzz/shared'
import { test } from '../browser-server.js'
import { hold, threat } from '../moderation/fixture.js'

const url = '/api/matches/demo/chat'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const input = (page: Page) => page.getByRole('textbox', { name: 'Chat message' })
const screenshot = (page: Page, name: string) =>
  page.screenshot({ path: '.cache/chat/' + name + '.png', fullPage: true })
async function navigateToChat(page: Page) {
  await page.goto('/')
  const chat = button(page, 'Chat')
  await chat.focus()
  await page.keyboard.press('Enter')
}
async function open(page: Page) {
  await navigateToChat(page)
  await expect(button(page, 'Log in to chat')).toBeVisible()
}
async function login(page: Page) {
  await button(page, 'Log in to chat').click()
  await signup(page)
  await expect(input(page)).toBeVisible()
}
async function signup(page: Page) {
  await button(page, 'Sign up').click()
  await page.getByLabel('Display name').fill('Mira')
  await page.getByLabel('Email address').fill(randomUUID() + '@example.com')
  await page.getByLabel('Password', { exact: true }).fill(randomUUID())
  await button(page, 'Create account').click()
  await expect(page.getByRole('heading', { name: 'Welcome, Mira' })).toBeVisible()
  await page.keyboard.press('Escape')
}
async function fan(page: Page, name: string) {
  const signup = await page.request.post('/api/auth/signup', {
    data: { name, email: randomUUID() + '@example.com', password: randomUUID() },
  })
  expect(signup.status()).toBe(201)
  const { token } = authResponse.parse(await signup.json())
  return async (text: string) => {
    const response = await page.request.post(url, {
      headers: { authorization: 'Bearer ' + token },
      data: { text },
    })
    expect(response.status()).toBe(201)
  }
}
async function send(page: Page, text: string) {
  await input(page).fill(text)
  await input(page).press('Enter')
}

test.describe('Shared demo room', () => {
  test.use({ seed: 53 })
  test('marks older posts for a guest without reordering the conversation', async ({
    page,
    play,
  }) => {
    await play()
    const sendPost = await fan(page, 'Tara')
    await sendPost('First game')
    await play(101)
    await sendPost('Next game')
    await open(page)
    await expect(page.locator('.message p')).toHaveText(['First game', 'Next game'])
    await expect(page.locator('.message').first()).toContainText('Earlier in this room · Game 1')
    await expect(page.locator('.message').last()).not.toContainText('Earlier')
  })
})

test('keeps history visible and hides sending for guests and fans when moderation is off', async ({
  page,
  play,
}) => {
  await play()
  const guest = await fan(page, 'Tara')
  await guest('Earlier conversation')
  await page.route('**/api/matches/demo/chat*', async (route) => {
    const response = await route.fetch()
    await route.fulfill({
      response,
      headers: { ...response.headers(), 'x-chat-mode': 'read-only' },
    })
  })
  await navigateToChat(page)
  await expect(page.getByText(/Chat is read-only/)).toBeVisible()
  await expect(button(page, 'Log in to chat')).toHaveCount(0)
  await button(page, 'Account').click()
  await signup(page)
  await expect(page.getByText('Earlier conversation')).toBeVisible()
  await expect(page.getByText(/Chat is read-only/)).toBeVisible()
  await expect(input(page)).toHaveCount(0)
})

test('reads as a guest, signs up, chats by keyboard and follows the score at five widths', async ({
  page,
  play,
}) => {
  await play(15)
  await open(page)
  await expect(page.getByText(/No messages yet/)).toBeVisible()
  const arjun = await fan(page, 'Arjun')
  const tara = await fan(page, 'Tara')
  await arjun('What a start! 🏏')
  await tara('That cover drive was perfect.')
  await expect(page.getByText('That cover drive was perfect.')).toBeVisible()
  await screenshot(page, 'guest')
  await login(page)
  await screenshot(page, 'authenticated')
  await input(page).fill('🏏'.repeat(281))
  await expect(page.getByText('281/280')).toBeVisible()
  await expect(button(page, 'Send message')).toBeDisabled()
  await send(page, 'क्या शॉट था! 🔥')
  await expect(page.locator('.mine p')).toHaveText('क्या शॉट था! 🔥')
  await arjun('Come on Coast, bring on the spin!')
  await tara('Abhi toh powerplay baaki hai 😄')
  await send(page, 'One more boundary this over?')
  await expect(page.locator('.message')).toHaveCount(6)
  await expect(input(page)).toHaveValue('')
  const score = page.getByRole('region', { name: 'Score' })
  const before = await score.innerText()
  await play()
  await expect.poll(() => score.innerText()).not.toBe(before)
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
        .locator('.chat-panel,.message,.composer,.match-nav,.score-box')
        .evaluateAll((els) => els.every((el) => el.scrollWidth <= el.clientWidth + 1)),
    ).toBe(true)
    await expect(input(page)).toBeInViewport()
    await expect(score).toBeInViewport()
    await screenshot(page, 'conversation-' + width)
  }
  // A short visual area exercises the compact layout with a keyboard open.
  await page.setViewportSize({ width: 390, height: 460 })
  await input(page).focus()
  await expect(input(page)).toBeInViewport({ ratio: 1 })
  await expect(score).toBeInViewport({ ratio: 1 })
  await expect(page.locator('.messages')).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await send(page, threat)
  await expect(page.getByText(/Message blocked/)).toBeVisible()
  await expect(page.locator('.message')).toHaveCount(6)
  await page.screenshot({
    path: '.cache/chat/moderation.png',
    mask: [input(page)],
    maskColor: '#eef3ef',
    fullPage: true,
  })
  await send(page, '<img src=x onerror=alert(1)>')
  await expect(page.locator('.mine p').last()).toHaveText('<img src=x onerror=alert(1)>')
  await expect(page.locator('.messages img,.messages a,.messages script')).toHaveCount(0)
  await button(page, 'Predict').click()
  await arjun('Nice over!')
  await expect(page.getByRole('img', { name: 'New messages' })).toBeVisible()
  await button(page, 'Live').click()
  await expect(
    page.getByRole('list', { name: 'Recent deliveries' }).getByRole('listitem').first(),
  ).toHaveAttribute('value', '16')
})

test('merges live messages with a held snapshot and both acknowledgement orderings', async ({
  page,
  play,
}) => {
  await play()
  const guest = await fan(page, 'Arjun')
  await guest('First')
  const release = hold(),
    loaded = hold()
  const ack = hold(),
    socketGate = hold()
  let posts = 0
  await page.routeWebSocket(/\/ws\?/, (socket) => {
    const server = socket.connectToServer()
    server.onMessage(async (frame) => {
      const item = JSON.parse(frame.toString())
      if (item.type === 'chat' && item.text === 'HTTP first') await socketGate.promise
      socket.send(frame)
      if (item.type === 'chat') socket.send(frame)
    })
  })
  await page.route('**/chat', async (route) => {
    const response = await route.fetch()
    if (route.request().method() === 'GET') {
      loaded.resolve()
      await release.promise
    } else if (++posts === 1) await ack.promise
    await route.fulfill({ response })
  })
  await navigateToChat(page)
  await loaded.promise
  await expect(page.getByText('Loading chat…')).toBeVisible()
  await expect(button(page, 'Log in to chat')).toHaveCount(0)
  await guest('During history')
  await expect(page.getByText('During history')).toBeVisible()
  release.resolve()
  await expect(page.locator('.message p')).toHaveText(['First', 'During history'])
  await expect(button(page, 'Log in to chat')).toBeVisible()
  await login(page)
  await send(page, 'Socket first')
  await expect(button(page, 'Sending')).toBeDisabled()
  await input(page).press('Enter')
  await expect(page.getByText('Socket first')).toHaveCount(1)
  ack.resolve()
  await expect(input(page)).toHaveValue('')
  expect(posts).toBe(1)
  await send(page, 'HTTP first')
  await expect(page.getByText('HTTP first')).toHaveCount(1)
  socketGate.resolve()
  await guest('Last')
  await expect(page.locator('.message p')).toHaveText([
    'First',
    'During history',
    'Socket first',
    'HTTP first',
    'Last',
  ])
  expect(posts).toBe(2)
})

test('handles failed reads, moderation outage, cooldown and session expiry', async ({
  page,
  play,
}) => {
  let fail = true
  let status = 503
  await page.route('**/api/matches/demo/chat*', async (route) => {
    if (route.request().method() === 'POST')
      return route.fulfill({
        status,
        headers: { 'Retry-After': '2' },
        json: { error: 'Unavailable' },
      })
    if (fail) return route.fulfill({ status: 503, json: { error: 'Unavailable' } })
    return route.continue()
  })
  await play()
  await open(page)
  await expect(page.getByText(/Couldn’t load/)).toBeVisible()
  fail = false
  await button(page, 'Retry').click()
  await expect(page.getByText(/No messages yet/)).toBeVisible()
  await login(page)
  await send(page, 'Great shot')
  await expect(page.getByText(/Chat is unavailable/)).toBeVisible()
  await expect(input(page)).toHaveValue('Great shot')
  status = 429
  await input(page).press('Enter')
  await expect(page.getByText(/Try again in 2s/)).toBeVisible()
  await expect(button(page, 'Send message')).toBeDisabled()
  await expect(button(page, 'Send message')).toBeEnabled()
  status = 401
  await input(page).press('Enter')
  await expect(page.getByText(/Session expired/)).toBeVisible()
  await expect(button(page, 'Log in to chat')).toBeVisible()
})

test('preserves the reading position and draft across offline recovery', async ({
  page,
  context,
  play,
}) => {
  await play()
  await open(page)
  await login(page)
  const senders = await Promise.all(['Arjun', 'Tara', 'Nila'].map((name) => fan(page, name)))
  for (let i = 0; i < 12; i++) await senders[i % 3]!('Over update ' + i)
  await expect(page.locator('.message')).toHaveCount(12)
  const list = page.getByRole('list', { name: 'Recent messages' })
  await list.focus()
  await page.keyboard.press('Home')
  await expect(button(page, 'Newest ↓')).toBeVisible()
  await senders[0]!('Incoming')
  await expect(button(page, 'New messages ↓')).toBeVisible()
  expect(await list.evaluate((el) => el.scrollTop)).toBe(0)
  await button(page, 'New messages ↓').click()
  await expect(page.getByText('Incoming')).toBeInViewport()
  await input(page).fill('Still here')
  await context.setOffline(true)
  await expect(button(page, 'Send message')).toBeDisabled()
  await expect(page.getByText('Waiting for connection')).toBeVisible()
  await senders[1]!('While offline')
  await play(2)
  await context.setOffline(false)
  await expect(page.getByText('While offline')).toBeInViewport()
  await expect(input(page)).toHaveValue('Still here')
  await expect(button(page, 'Send message')).toBeEnabled()
  await button(page, 'Live').click()
  await expect(
    page.getByRole('list', { name: 'Recent deliveries' }).getByRole('listitem').first(),
  ).toHaveAttribute('value', '3')
})
