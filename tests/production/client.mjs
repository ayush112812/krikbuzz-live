import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { request } from 'node:https'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from '@playwright/test'

export async function until(check, ms = 20000) {
  const deadline = performance.now() + ms
  while (!(await check())) {
    assert(performance.now() < deadline, 'Condition timed out')
    await sleep(300)
  }
}

export const match = '/api/matches/demo'
export function client(ca, hostname = 'localhost') {
  let pin
  function api(path, status = 200, { body, token, headers = {} } = {}) {
    return new Promise((resolve, reject) => {
      const req = request(
        {
          hostname: '127.0.0.1',
          servername: hostname,
          ca,
          port: 18443,
          path,
          signal: AbortSignal.timeout(8000),
          agent: false,
          method: body ? 'POST' : 'GET',
          headers: {
            host: hostname + ':18443',
            ...headers,
            ...(body && { 'content-type': 'application/json' }),
            ...(token && { authorization: 'Bearer ' + token }),
          },
        },
        (res) => {
          // Only pin a key after validating both the fresh CA and hostname.
          const key = res.socket
            .getPeerX509Certificate()
            .publicKey.export({ type: 'spki', format: 'der' })
          pin = createHash('sha256').update(key).digest('base64')
          let data = ''
          res.on('data', (chunk) => {
            data += chunk
          })
          res.on('error', reject)
          res.on('end', () =>
            resolve({
              status: res.statusCode,
              headers: res.headers,
              hub: res.headers['x-krikbuzz-hub'],
              data,
            }),
          )
        },
      )
      req.on('error', reject)
      req.end(body ? JSON.stringify(body) : undefined)
    }).then((result) => {
      assert.equal(result.status, status, path + ' status ' + result.status)
      return result
    })
  }
  const snapshot = async () =>
    JSON.parse((await api('/api/matches')).data).matches.find((m) => m.id === 'demo')
  const history = async (since) =>
    JSON.parse((await api(match + '/balls?since=' + since)).data).balls
  return { api, snapshot, history, pin: () => pin }
}

export async function accountAndPrediction(stack, web, ca) {
  const { api, snapshot, history } = web
  const details = { email: randomUUID() + '@example.com', password: randomUUID() }
  const signup = await api('/api/auth/signup', 201, { body: { ...details, name: 'Mira' } })
  const { token, user } = JSON.parse(signup.data)
  assert(token && user.role === 'fan')
  const login = JSON.parse((await api('/api/auth/login', 200, { body: details })).data)
  assert(login.token && login.user.id === user.id)
  const hubs = new Set()
  for (let i = 3; i <= 21; i++) {
    const result = await api('/api/auth/' + (i % 2 ? 'signup' : 'login'), i === 21 ? 429 : 400, {
      body: {},
      headers: {
        'x-forwarded-for': '192.0.2.' + i,
        'x-real-ip': '192.0.2.' + i,
        forwarded: 'for=192.0.2.' + i,
      },
    })
    hubs.add(result.hub)
  }
  assert.deepEqual([...hubs].sort(), ['api-a', 'api-b'])
  await stack.probe(ca, 'limits')
  await api('/api/auth/login', 429, { body: {} })
  const current = await snapshot()
  const { innings, over, gameId } = current.predictionWindow
  const pick = await api(match + '/predictions', 201, {
    token,
    body: { innings, over, bucket: '6-10' },
    headers: { 'X-Game-Id': gameId },
  })
  const seen = new Set()
  for (let i = 0; i < 6; i++) {
    const result = await api(match + '/chat', i === 5 ? 429 : 503, {
      token,
      body: { text: 'Great shot' },
    })
    seen.add(result.hub)
  }
  assert.deepEqual([...seen].sort(), ['api-a', 'api-b'])
  const chat = await api(match + '/chat')
  assert.equal(chat.headers['x-chat-mode'], 'read-only')
  assert.deepEqual(JSON.parse(chat.data).messages, [])
  const board = async () => {
    const response = await api(match + '/leaderboard', 200, { token })
    return { hub: response.hub, ...JSON.parse(response.data) }
  }
  const first = await board(),
    second = await board()
  assert(first.hub !== second.hub && [first.hub, second.hub].includes(signup.hub))
  assert(first.predictions.length === 1 && second.predictions.length === 1)
  console.log('Cross-hub account, signing, auth and chat limits passed. Prediction via', pick.hub)
  await until(async () => (await board()).predictions[0].status === 'scored', 60000)
  const final = await board()
  const deliveries = (await history(0)).filter(
    (b) => b.gameId === gameId && b.innings === innings && b.over === over,
  )
  const runs = deliveries.reduce((n, b) => n + b.totalRuns, 0)
  const points = runs >= 6 && runs <= 10 ? 10 : 3
  assert.equal(final.predictions[0].actualRuns, runs)
  assert.equal(final.predictions[0].points, points)
  assert.equal(final.leaderboard[0].userId, user.id)
  assert.equal(final.leaderboard[0].points, points)
  console.log('Settled over', over, 'runs', runs, 'points', points)
  return token
}

export async function browserFailover(stack, web) {
  // A disposable Chromium profile accepts only this specific local certificate
  // key. Node verifies the chain on every HTTPS request and the probe uses it for WSS.
  const browser = await chromium.launch({
    channel: process.env.PLAYWRIGHT_CHANNEL,
    args: [
      '--ignore-certificate-errors-spki-list=' + web.pin(),
      '--host-resolver-rules=MAP localhost 127.0.0.1',
    ],
  })
  try {
    // Keep the isolated profile alive when the original tab closes.
    const context = await browser.newContext({ viewport: { width: 360, height: 740 } })
    const page = await context.newPage()
    const cursors = [],
      applied = []
    let ready = 0
    page.on('websocket', (ws) => {
      const url = new URL(ws.url())
      assert.equal(url.protocol, 'wss:')
      cursors.push(Number(url.searchParams.get('since')))
      ws.on('framereceived', ({ payload }) => {
        const frame = JSON.parse(payload.toString())
        if (frame.type === 'ball') applied.push(frame.seq)
        if (frame.type === 'ready') ready++
      })
    })
    await page.goto('https://localhost:18443/match/demo')
    await page.getByRole('heading', { name: 'Coast vs Hills' }).waitFor()
    await page.getByText('Available offline').waitFor()
    await page.getByRole('button', { name: 'Chat', exact: true }).click()
    await page.getByText(/Chat is read-only/).waitFor()
    assert.equal(await page.getByLabel('Chat message').count(), 0)
    await page.getByRole('button', { name: 'Live', exact: true }).click()
    await until(() => ready === 1 && applied.length >= 1)
    const active = ['api-a', 'api-b'].filter((h) =>
      stack.compose('logs', '--no-log-prefix', h).includes('WebSocket registered'),
    )
    assert.equal(active.length, 1)
    const victim = active[0]
    const before = applied.at(-1)
    stack.compose('stop', victim)
    await sleep(2200)
    for (let i = 0; i < 6; i++)
      assert.equal((await web.api('/api/matches')).hub, victim === 'api-a' ? 'api-b' : 'api-a')
    await until(() => ready >= 2 && applied.at(-1) > before)
    assert(cursors.at(-1) >= before)
    applied.forEach((seq, i) => assert.equal(seq, cursors[0] + i + 1))
    const latest = page
      .getByRole('list', { name: 'Recent deliveries' })
      .getByRole('listitem')
      .first()
    await until(async () => Number(await latest.getAttribute('value')) >= before + 1)
    stack.compose('start', victim)
    await until(async () => (await web.api('/api/health')).hub === victim)
    console.log('HTTPS mobile navigation and WSS rejoin after stopping', victim, { cursors, ready })
    await context.setOffline(true)
    await page.getByLabel('Match connection').filter({ hasText: 'Offline' }).waitFor()
    await page.close()
    const offline = await context.newPage()
    const response = await offline.goto('https://localhost:18443/')
    assert(response.fromServiceWorker())
    await offline.getByRole('region', { name: 'Full scorecard' }).waitFor()
    await offline.locator('time[datetime]').waitFor()
    console.log('Offline HTTPS relaunch from Caddy shell and stored scorecard passed')
  } finally {
    await browser.close()
  }
}
