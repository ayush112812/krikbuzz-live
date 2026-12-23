import { randomBytes, randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { testPool } from '../fixture.js'

test('a delayed frame cannot take focus back after tabbing into signup', async ({ page }) => {
  const start = Date.now()
  await page.clock.install({ time: start })
  await page.goto('/')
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
  const pool = await testPool()
  try {
    await page.clock.install()
    await page.goto('/')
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
  } finally {
    try {
      await pool.query('delete from users where email=$1', [email])
    } finally {
      await pool.end()
    }
  }
})

test('guest access and retry after a network failure remain available', async ({ page }) => {
  await page.goto('/')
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
