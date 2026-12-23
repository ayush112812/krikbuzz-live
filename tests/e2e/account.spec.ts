import { randomBytes, randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import { test } from '../browser-server.js'

test('a delayed frame cannot take focus back after tabbing into signup', async ({ page }) => {
  const start = Date.now()
  await page.clock.install({ time: start })
  await page.goto('/')
  await page.getByRole('button', { name: 'Account', exact: true }).click()
  await page.clock.pauseAt(start + 60000)
  await page.getByRole('button', { name: 'Sign up', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeFocused()
  await page.getByLabel('Display name').fill('Test Fan')
  await page.keyboard.press('Tab')
  const email = page.getByLabel('Email address')
  await expect(email).toBeFocused()
  await page.clock.runFor(32)
  await expect(email).toBeFocused()
})

test('mobile signup, keyboard login, logout and expiry use the isolated API', async ({ page }) => {
  const email = randomUUID() + '@example.com'
  const password = randomBytes(20).toString('hex')
  await page.clock.install()
  await page.goto('/')
  await page.getByRole('button', { name: 'Account', exact: true }).click()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const emailInput = page.getByLabel('Email address')
  const passwordInput = page.getByLabel('Password', { exact: true })
  await button('Sign up').click()
  await page.getByLabel('Display name').fill('Test Fan')
  await page.keyboard.press('Tab')
  await expect(emailInput).toBeFocused()
  await emailInput.fill(email)
  await passwordInput.fill('short')
  await button('Create account').click()
  await expect(page.getByRole('alert')).toContainText('8 to 256')
  await button('Show password').click()
  await expect(passwordInput).toHaveAttribute('type', 'text')
  await button('Hide password').click()
  await expect(passwordInput).toHaveAttribute('type', 'password')
  await passwordInput.fill(password)
  let count = 0
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/auth/signup', async (route) => {
    count++
    await wait
    await route.continue()
  })
  await passwordInput.press('Enter')
  await expect(button('Please wait…')).toBeDisabled()
  await page.keyboard.press('Enter')
  await expect.poll(() => count).toBe(1)
  release()
  await expect(page.getByRole('heading', { name: 'Welcome, Test Fan' })).toBeVisible()
  expect(count).toBe(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0)
  await button('Log out').click()
  await expect(page.getByRole('alert')).toContainText('logged out')
  await emailInput.fill(email)
  await passwordInput.fill(password + 'x')
  await button('Log in').click()
  await expect(page.getByRole('alert')).toHaveText('Incorrect email or password.')
  await passwordInput.fill(password)
  await passwordInput.press('Enter')
  await expect(button('Log out')).toBeVisible()
  await page.clock.fastForward(31 * 60 * 1000)
  await expect(page.getByRole('alert')).toContainText('session expired')
  await expect(button('Log in')).toBeVisible()
  await expect(passwordInput).toHaveValue('')
})

test('guest access and retry after a network failure remain available', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Account', exact: true }).click()
  await page.route('**/api/auth/login', (route) => route.abort())
  await page.getByLabel('Email address').fill('fan@example.com')
  await page.getByLabel('Password', { exact: true }).fill(randomUUID())
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByRole('alert')).toContainText('Could not connect')
  await expect(page.getByRole('button', { name: 'Log in' })).toBeEnabled()
  await page.getByRole('button', { name: 'Continue as guest' }).click()
  await expect(page.getByRole('heading', { name: 'Guest access' })).toBeVisible()
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('')
})

for (const mode of ['login', 'signup']) {
  test(
    'dismissal clears the unfinished ' + mode + ' form and restores masking',
    async ({ page, play }) => {
      const account = page.getByRole('button', { name: 'Account', exact: true })
      const input = page.getByLabel('Password', { exact: true })
      let connections = 0
      page.on('websocket', (socket) => {
        if (new URL(socket.url()).pathname === '/ws') connections++
      })
      await play()
      await page.goto('/')
      await expect(page.getByRole('status', { name: 'Match connection' })).toHaveText('Live')
      await account.click()
      if (mode === 'signup')
        await page.getByRole('button', { name: 'Sign up', exact: true }).click()
      for (const via of ['escape', 'close', 'native']) {
        await input.evaluate((field) => {
          ;(field as HTMLInputElement).value = crypto.randomUUID()
        })
        expect(await input.evaluate((el) => (el as HTMLInputElement).value.length)).toBeGreaterThan(
          0,
        )
        await page.getByRole('button', { name: 'Show password' }).click()
        await expect(input).toHaveAttribute('type', 'text')
        if (via === 'escape') await page.keyboard.press('Escape')
        else if (via === 'close') await page.getByRole('button', { name: 'Close account' }).click()
        else
          await page.locator('dialog').evaluate((dialog) => (dialog as HTMLDialogElement).close())
        await expect(account).toBeFocused()
        await account.click()
        await expect(input).toHaveAttribute('type', 'password')
        expect(await input.evaluate((el) => (el as HTMLInputElement).value.length)).toBe(0)
        await expect(page.getByLabel('Display name')).toHaveCount(mode === 'signup' ? 1 : 0)
      }
      await page.keyboard.press('Escape')
      await play()
      await expect(page.locator('.delivery').first()).toHaveAttribute('value', '2')
      expect(connections).toBe(1)
    },
  )
}

test('closing a pending signup invalidates the old response without ending a later session', async ({
  page,
}) => {
  const account = page.getByRole('button', { name: 'Account', exact: true })
  const submit = page.getByRole('button', { name: 'Create account' })
  const input = page.getByLabel('Password', { exact: true })
  await page.goto('/')
  await account.click()
  await page.getByRole('button', { name: 'Sign up', exact: true }).click()
  const signup = async (name: string) => {
    await page.getByLabel('Display name').fill(name)
    await page.getByLabel('Email address').fill(randomUUID() + '@example.com')
    await input.fill(randomUUID())
    await submit.click()
  }
  // Hold only the first, already completed response, after the fetch could be aborted.
  await page.evaluate(() => {
    const original = window.fetch.bind(window)
    window.fetch = async (...args) => {
      const response = await original(...args)
      if (args[0] === '/api/auth/signup') {
        window.fetch = original
        const body = await response.json()
        response.json = async () => {
          document.body.dataset.held = 'yes'
          await new Promise<void>((resolve) =>
            window.addEventListener('release', () => resolve(), { once: true }),
          )
          return body
        }
      }
      return response
    }
  })
  await signup('Earlier')
  await expect(page.locator('body')).toHaveAttribute('data-held', 'yes')
  await page.keyboard.press('Escape')
  await account.click()
  await expect(submit).toBeEnabled()
  await signup('Current')
  const heading = page.getByRole('heading', { name: 'Welcome, Current' })
  await expect(heading).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('release')))
  await page.keyboard.press('Escape')
  await account.click()
  await expect(heading).toBeVisible()
})
