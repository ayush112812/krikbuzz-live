import { randomBytes, randomUUID } from 'node:crypto'
import {
  authResponse,
  ballsResponse,
  liveScoreFromSnapshot,
  matchesResponse,
  simulationResponse,
} from '@krikbuzz/shared'
import { SignJWT } from 'jose'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createApp } from '../../server/src/app.js'
import { advanceMatch } from '../../server/src/writer.js'
import { createStorage } from '../../server/src/storage.js'
import { fixture as services, createTestAccount } from '../fixture.js'
import { isolatedMatch } from '../match-fixture.js'

const key = randomBytes(32)
const path = '/api/matches/demo'
let fixture: Awaited<ReturnType<typeof isolatedMatch>>
let app: ReturnType<typeof createApp>
let origin: string

beforeEach(async () => {
  fixture = await isolatedMatch()
  app = createApp(
    { ...createStorage({ ...services, namespace: fixture.schema }), db: fixture.db },
    false,
    key,
  )
  origin = await app.listen({ host: '127.0.0.1', port: 0 })
})

afterEach(async () => {
  await app?.close()
  await fixture?.close()
})

async function snapshot() {
  const response = await fetch(origin + '/api/matches')
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  const { matches } = matchesResponse.parse(await response.json())
  expect(matches).toHaveLength(1)
  return matches[0]!
}

async function history(query = '') {
  const response = await fetch(origin + path + '/balls' + query)
  expect(response.status).toBe(200)
  return ballsResponse.parse(await response.json()).balls
}

it('serves the initial demo snapshot to guests and distinguishes empty history from an unknown match', async () => {
  expect(await snapshot()).toMatchObject({
    id: 'demo',
    gameId: 1,
    status: 'live',
    innings: 1,
    latestSeq: 0,
    lastBallAt: null,
    battingTeam: 'Coast',
    bowlingTeam: 'Hills',
    striker: 'A. Rao',
    nonStriker: 'P. Das',
    bowler: 'S. Khan',
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    runRate: 0,
    target: null,
    currentOver: 1,
    overStarted: false,
    nextOverToPredict: 1,
    predictionWindow: { gameId: 1, innings: 1, over: 1 },
    scorecard: { innings: [{ runs: 0, deliveries: 0 }] },
    recentBalls: [],
    previousResult: null,
  })
  expect(await history()).toEqual([])
  expect((await fetch(origin + '/api/matches/absent/balls?since=0')).status).toBe(404)
})

it('pins guest snapshots to the same committed state during concurrent writes and keeps only 24 recent balls', async () => {
  const start = Date.now() + 60000
  for (let n = 1; n <= 30; n++) {
    const [step, view] = await Promise.all([
      advanceMatch(fixture.db, 'demo', 'auto', new Date(start + n * 3000)),
      snapshot(),
    ])
    expect(step).toMatchObject({ kind: 'committed', seq: n })
    expect([n - 1, n]).toContain(view.latestSeq)
    expect(view.recentBalls).toHaveLength(Math.min(24, view.latestSeq))
    expect(view.scorecard.innings[0]).toMatchObject({ runs: view.runs, deliveries: view.latestSeq })
    if (view.latestSeq)
      expect(view.recentBalls.at(-1)).toMatchObject({
        type: 'ball',
        seq: view.latestSeq,
        gameId: view.gameId,
        createdAt: view.lastBallAt,
        after: liveScoreFromSnapshot(view),
        score: {
          runs: view.runs,
          wickets: view.wickets,
          overs: view.overs,
          legalBalls: view.legalBalls,
        },
      })
  }
  const all = await history()
  expect(all.map((b) => b.seq)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1))
  expect(all[0]).toMatchObject({
    seq: 1,
    matchId: 'demo',
    commentary: null,
    commentaryStatus: 'pending',
  })
  expect(await history('?since=0')).toEqual(all)
  expect(await history('?since=6')).toEqual(all.slice(6))
  expect((await snapshot()).recentBalls).toEqual(all.slice(6))
  expect(await history('?since=30')).toEqual([])
  expect(await history('?since=9007199254740991')).toEqual([])
}, 15000)

it('still reads older deliveries without the active player projection', async () => {
  await advanceMatch(fixture.db, 'demo', 'auto')
  const [original] = await history()
  expect(original?.after).toBeDefined()
  await fixture.pool.query("UPDATE balls SET score_after = score_after - 'after' WHERE seq=1")
  expect(await history()).toEqual([{ ...original, after: undefined }])
  expect(liveScoreFromSnapshot(await snapshot())).toEqual(original?.after)
})

it('keeps scoring facts stable and hides claim and dispatch metadata during enrichment', async () => {
  await advanceMatch(fixture.db, 'demo', 'auto')
  const [ball] = await history()
  expect(ball?.commentaryStatus).toBe('pending')
  await fixture.pool.query(
    "UPDATE balls SET commentary_status='processing', commentary_claim_id=$1, commentary_claimed_at=now(), commentary_attempts=1 WHERE seq=1",
    [randomUUID()],
  )
  const enriched = [{ ...ball, commentaryStatus: 'processing' }]
  expect(await history()).toEqual(enriched)
  expect((await snapshot()).recentBalls).toEqual(enriched)
})

it('reports a missing committed tail instead of returning an incomplete range', async () => {
  await advanceMatch(fixture.db, 'demo', 'auto')
  await fixture.pool.query("UPDATE matches SET latest_seq = 2 WHERE id='demo'")
  const response = await fetch(origin + path + '/balls?since=0')
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({ error: 'Match service unavailable' })
})

it('rejects non-decimal, duplicate, fractional and unsafe cursors', async () => {
  for (const since of [
    '',
    'x',
    '-1',
    '-0',
    '1.0',
    '1e3',
    '0x10',
    '2%20',
    '9007199254740992',
    '0&since=1',
  ]) {
    const response = await fetch(origin + path + '/balls?since=' + since)
    expect(response.status).toBe(400)
    await response.body?.cancel()
  }
})

async function login(role: 'fan' | 'admin') {
  const account = { name: 'Test', email: randomUUID() + '@example.com', password: randomUUID() }
  await createTestAccount(fixture.db, account, role)
  const response = await fetch(origin + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(account),
  })
  expect(response.status).toBe(200)
  return authResponse.parse(await response.json())
}

async function simulate(token?: string, id = 'demo', body?: string) {
  const headers = new Headers()
  if (token) headers.set('Authorization', 'Bearer ' + token)
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  const response = await fetch(origin + '/api/matches/' + id + '/simulate', {
    method: 'POST',
    headers,
    ...(body !== undefined ? { body } : {}),
  })
  return { status: response.status, data: await response.json() }
}

it('checks the real admin role before match lookup and rejects expired or demoted administrators', async () => {
  const fan = await login('fan')
  const admin = await login('admin')
  const expired = await new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(admin.user.id)
    .setIssuer('krikbuzz-live')
    .setAudience('krikbuzz-api')
    .setIssuedAt()
    .setExpirationTime('1m ago')
    .sign(key)
  expect((await simulate()).status).toBe(401)
  expect((await simulate('malformed')).status).toBe(401)
  expect((await simulate(expired)).status).toBe(401)
  expect((await simulate(fan.token)).status).toBe(403)
  expect((await simulate(fan.token, 'absent')).status).toBe(403)
  expect((await simulate(admin.token, 'absent')).status).toBe(404)
  expect((await simulate(admin.token, 'demo', '{"seq":999,"runs":6}')).status).toBe(400)
  const control = await fetch(origin + path + '/simulate?gameId=2', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + admin.token },
  })
  expect(control.status).toBe(400)
  await control.body?.cancel()
  await fixture.pool.query("UPDATE matches SET status='paused' WHERE id='demo'")
  expect((await simulate(admin.token)).status).toBe(409)
  await fixture.pool.query("UPDATE matches SET status='live' WHERE id='demo'")
  await fixture.pool.query("UPDATE users SET role='fan' WHERE id=$1", [admin.user.id])
  expect((await simulate(admin.token)).status).toBe(403)
  await fixture.pool.query('DELETE FROM users WHERE id=$1', [admin.user.id])
  expect((await simulate(admin.token)).status).toBe(401)
  expect(await history()).toEqual([])
})

it.each([undefined, '', '{}'])(
  'accepts an empty admin POST (%j), returns its committed sequence and throttles a concurrent request',
  async (body) => {
    const { token } = await login('admin')
    const requests = await Promise.all([
      simulate(token, 'demo', body),
      simulate(token, 'demo', body),
    ])
    expect(requests.map((r) => r.status).sort()).toEqual([200, 429])
    expect(simulationResponse.parse(requests.find((r) => r.status === 200)?.data)).toEqual({
      seq: 1,
    })
    expect((await history()).map((b) => b.seq)).toEqual([1])
    expect((await advanceMatch(fixture.db, 'demo', 'auto')).kind).toBe('waiting')
  },
)

it('allows one delivery when an admin request races a due automatic tick', async () => {
  const { token } = await login('admin')
  const [manual, automatic] = await Promise.all([
    simulate(token),
    advanceMatch(fixture.db, 'demo', 'auto'),
  ])
  expect([
    [200, 'waiting'],
    [429, 'committed'],
  ]).toContainEqual([manual.status, automatic.kind])
  expect((await history()).map((b) => b.seq)).toEqual([1])
})

it('returns redacted errors instead of replacing a corrupted checkpoint', async () => {
  const { token } = await login('admin')
  await fixture.pool.query("UPDATE matches SET scorecard='{\"private\":true}' WHERE id='demo'")
  expect((await simulate(token)).status).toBe(503)
  const response = await fetch(origin + '/api/matches')
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({ error: 'Match service unavailable' })
  expect(await history()).toEqual([])
})
