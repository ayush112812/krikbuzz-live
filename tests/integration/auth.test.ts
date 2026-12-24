import { randomBytes, randomUUID } from 'node:crypto'
import { Writable } from 'node:stream'
import { SignJWT, decodeJwt } from 'jose'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createApp } from '../../server/src/app.js'
import { createStorage } from '../../server/src/storage.js'
import { requireUser } from '../../server/src/auth.js'
import { createTestAccount, fixture, testPool } from '../fixture.js'
import { authResponse } from '@krikbuzz/shared'

const key = randomBytes(32)
const password = randomBytes(24).toString('hex')
const account = { email: randomUUID() + '@example.com', password, name: 'Test Fan' }
const admin = { ...account, email: randomUUID() + '@example.com', name: 'Test Admin' }
let logs = ''
const stream = new Writable({
  write(chunk, _encoding, done) {
    logs += chunk.toString()
    done()
  },
})
const storage = createStorage(fixture)
const app = createApp(storage, stream, key)
let origin: string
let pool: Awaited<ReturnType<typeof testPool>>
const emails = [account.email, admin.email]
const sentTokens: string[] = []

beforeAll(async () => {
  pool = await testPool()
  app.get('/admin-test', { preHandler: requireUser(storage.db, key, 'admin') }, async (req) => ({
    role: req.user?.role,
  }))
  app.get('/user-test', { preHandler: requireUser(storage.db, key) }, async (req) => ({
    role: req.user?.role,
  }))
  origin = await app.listen({ host: '127.0.0.1', port: 0 })
})
afterAll(async () => {
  await app.close()
  if (pool) {
    try {
      await pool.query('delete from users where email = any($1::text[])', [emails])
    } finally {
      await pool.end()
    }
  }
})

async function post(path: string, body: unknown) {
  const res = await fetch(origin + '/api/auth/' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = (await res.json()) as Record<string, unknown>
  if (typeof data.token === 'string') sentTokens.push(data.token)
  return { status: res.status, data, cache: res.headers.get('cache-control') }
}
async function login(email: string) {
  const res = await post('login', { email, password })
  expect(res.status).toBe(200)
  return authResponse.parse(res.data)
}
async function access(token?: string, path = '/admin-test') {
  const r = await fetch(origin + path, {
    headers: token ? { authorization: 'Bearer ' + token } : {},
  })
  return r.status
}
it('creates only a fan over HTTP, normalizes email and returns a safe signed session', async () => {
  const res = await post('signup?role=admin', {
    ...account,
    email: ' ' + account.email.toUpperCase() + ' ',
    role: 'admin',
  })
  expect(res.status).toBe(201)
  expect(res.cache).toBe('no-store')
  const { user, token } = authResponse.parse(res.data)
  expect(user).toEqual({
    id: expect.any(String),
    role: 'fan',
    name: account.name,
    email: account.email,
  })
  const claims = decodeJwt(token)
  expect(claims.sub).toBe(user.id)
  expect(claims.exp! - claims.iat!).toBe(1800)
  const { rows } = await pool.query('select password_hash from users where id=$1', [user.id])
  expect(rows[0].password_hash.startsWith('$argon2id$')).toBe(true)
  expect((await post('signup', account)).status).toBe(409)
  const session = await login(account.email.toUpperCase())
  expect(session.user).toEqual(user)
  expect(await access(session.token, '/user-test')).toBe(200)
  expect(await access(session.token)).toBe(403)
})

it('chooses one winner for concurrent signups', async () => {
  const email = randomUUID() + '@example.com'
  emails.push(email)
  const attempts = await Promise.all(
    [email, email.toUpperCase()].map((value) => post('signup', { ...account, email: value })),
  )
  expect(attempts.map((r) => r.status).sort()).toEqual([201, 409])
  expect((await pool.query('select id from users where email=$1', [email])).rowCount).toBe(1)
})

it('rejects malformed JSON, invalid email, missing fields and invalid passwords', async () => {
  for (const payload of [
    { ...account, email: 'no' },
    { email: account.email },
    { ...account, password: 'short' },
    { ...account, password: 42 },
    { ...account, name: '  ' },
  ]) {
    expect((await post('signup', payload)).status).toBe(400)
  }
  expect((await post('login', {})).status).toBe(400)
  const malformed = await app.inject({
    method: 'POST',
    url: '/api/auth/signup',
    payload: '{',
    headers: { 'content-type': 'application/json' },
  })
  expect(malformed.statusCode).toBe(400)
})
it('uses identical responses for unknown email and wrong password', async () => {
  const email = randomUUID() + '@example.com'
  emails.push(email)
  await createTestAccount(storage.db, { ...account, email }, 'fan')
  const known = await post('login', { email, password: password + 'x' })
  const unknown = await post('login', { email: randomUUID() + '@example.com', password })
  expect(known.status).toBe(401)
  expect(known).toEqual(unknown)
})
it('checks token signature, algorithm, expiration and authoritative role on every request', async () => {
  const user = await createTestAccount(storage.db, admin, 'admin')
  expect(user?.role).toBe('admin')
  expect(
    await createTestAccount(storage.db, { ...admin, password: randomUUID() }, 'fan'),
  ).toBeUndefined()
  const session = await login(admin.email)
  expect(await access(session.token)).toBe(200)
  const sign = (secret: Uint8Array, alg: string, expires?: string) => {
    const jwt = new SignJWT({ role: 'admin' })
      .setSubject(session.user.id)
      .setIssuer('krikbuzz-live')
      .setAudience('krikbuzz-api')
      .setIssuedAt()
      .setProtectedHeader({ alg })
    if (expires) jwt.setExpirationTime(expires)
    return jwt.sign(secret)
  }
  for (const invalid of [
    undefined,
    'malformed',
    await sign(randomBytes(32), 'HS256', '1h'),
    await sign(key, 'HS256', '1s ago'),
    await sign(key, 'HS256'),
    await sign(key, 'HS384', '1h'),
  ]) {
    expect(await access(invalid)).toBe(401)
  }
  await pool.query("update users set role='fan' where id=$1", [session.user.id])
  expect(await access(session.token)).toBe(403)
  expect(await access(await sign(key, 'HS256', '1h'))).toBe(403)
  await pool.query('delete from users where id=$1', [session.user.id])
  expect(await access(session.token)).toBe(401)
})
it('throttles repeated attempts independently of public health', async () => {
  const attempt = () =>
    app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '192.0.2.1', payload: {} })
  for (let i = 0; i < 20; i++) expect((await attempt()).statusCode).toBe(400)
  expect((await attempt()).statusCode).toBe(429)
  const other = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    remoteAddress: '192.0.2.2',
    payload: {},
  })
  expect(other.statusCode).toBe(400)
  expect((await app.inject('/api/health')).body).toBe('{"status":"ok"}')
})
it('omits credentials, hashes and bearer values from actual logger output', async () => {
  const marker = randomUUID()
  app.log.info(
    {
      password,
      token: marker,
      req: { headers: { authorization: 'Bearer ' + marker } },
      signingKey: key.toString('hex'),
    },
    'redaction check',
  )
  expect(logs).toContain('redaction check')
  expect(
    [marker, password, key.toString('hex'), 'Bearer ', '$argon2id$', ...sentTokens].some((value) =>
      logs.includes(value),
    ),
  ).toBe(false)
})
