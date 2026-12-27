import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import WebSocket from 'ws'
import { request } from 'node:http'
import { rehearsal } from './stack.mjs'
import { client, accountAndPrediction, browserFailover, until, match } from './client.mjs'

const lab = rehearsal()
const stack = lab.main
const { compose, sql } = stack
const latest = "select latest_seq from matches where id='demo'"
const backlog =
  'select count(*) from balls b join matches m on m.id=b.match_id where b.seq>m.publish_after and published_at is null'
const facts = `select latest_seq, (select count(*) from balls), (select sum(total_runs) from balls),
  (select count(*) from users), (select sum(points) from predictions), (select count(*) from chat_messages)
  from matches where id='demo'`

function verifyHistory(rows, through) {
  assert(rows.length >= through)
  rows.forEach((b, i) => assert.equal(b.seq, i + 1))
}

async function start() {
  console.log('Building two runtime images and preparing fresh volumes')
  compose('build', 'api-a', 'caddy')
  stack.init()
  assert.match(stack.prepare(), /Demo created/)
  assert.match(stack.prepare(), /Existing demo preserved/)
  assert.equal(sql('select count(*) from drizzle.__drizzle_migrations'), '9')
  const worker = ['run', '--rm', '--no-deps', '-T', 'tools', 'node', 'server/dist/commentate.js']
  assert.match(stack.run(worker).toString(), /Commentary disabled/)
  assert.deepEqual(JSON.parse(stack.run([...worker, '--status']).toString()), [])
  assert.equal(sql('select count(*) from ai_requests'), '0')
  assert.equal(sql("select has_schema_privilege('krikbuzz','public','CREATE')"), 'f')
  stack.run(
    [
      'run',
      '--rm',
      '--no-deps',
      '-T',
      '-e',
      'ACCOUNT_EMAIL',
      '-e',
      'ACCOUNT_PASSWORD',
      '-e',
      'ACCOUNT_NAME',
      'tools',
      'node',
      'server/dist/account.js',
      'admin',
    ],
    {
      env: {
        ACCOUNT_NAME: 'Operator',
        ACCOUNT_EMAIL: randomUUID() + '@example.com',
        ACCOUNT_PASSWORD: randomUUID(),
      },
    },
  )
  assert.equal(sql("select count(*) from users where role='admin'"), '1')
  compose('up', '-d', '--no-build', '--wait', '--wait-timeout', '90')
  const ca = stack.run(['exec', '-T', 'caddy', 'cat', '/data/caddy/pki/authorities/local/root.crt'])
  const web = client(ca)
  compose('exec', '-T', 'caddy', 'caddy', 'validate', '--config', '/etc/caddy/Caddyfile')
  const path = '/api/health?a=1&b=a%2Fb&b=2'
  const target = 'https://localhost:18443' + path
  for (const host of ['localhost', 'www.localhost']) {
    const redirect = await new Promise((resolve, reject) => {
      request(
        {
          hostname: '127.0.0.1',
          port: 18080,
          path,
          headers: { host: host + ':18080' },
          signal: AbortSignal.timeout(5000),
        },
        (res) => {
          res.resume()
          resolve(res)
        },
      )
        .on('error', reject)
        .end()
    })
    assert.equal(redirect.statusCode, 308)
    assert.equal(redirect.headers.location, target)
  }
  const alias = await client(ca, 'www.localhost').api(path, 308)
  assert.equal(alias.headers.location, target)
  console.log('Caddy validation, canonical HTTP and HTTPS alias redirects passed')
  assert.equal((await web.api('/api/health')).data, '{"status":"ok"}')
  for (const [path, mime] of [
    ['/sw.js', 'application/javascript'],
    ['/manifest.webmanifest', 'application/manifest+json'],
  ]) {
    const { headers, data } = await web.api(path)
    assert.equal(headers['cache-control'], 'no-cache')
    assert.equal(headers['content-type'].split(';')[0], mime)
    if (path === '/sw.js') assert.match(data, /krikbuzz-shell-/)
    else assert.equal(JSON.parse(data).start_url, '/')
  }
  await web.api('/assets/absent.js', 404)
  for (const path of ['/api', '/api/unknown', '/ws/unknown', '/ws']) {
    assert(!(await web.api(path, 404)).data.includes('<html'))
  }
  await web.api('/api/ready')
  assert.deepEqual(JSON.parse((await web.api(match + '/summaries')).data), { summaries: [] })
  assert.match(
    stack.run([...worker.slice(0, -1), 'server/dist/summarize.js']).toString(),
    /Summaries disabled/,
  )
  const ask = match + '/ask'
  const disabled = await web.api(ask, 503, { body: { question: 'Who is the top scorer?' } })
  assert.match(JSON.parse(disabled.data).error, /not configured/)
  const refused = await web.api(ask, 200, { body: { question: 'Who will win tomorrow?' } })
  assert.equal(JSON.parse(refused.data).status, 'unsupported')
  assert.equal(sql('select count(*) from ai_requests'), '0')
  const cursor = (await web.snapshot()).latestSeq
  await until(async () => (await web.snapshot()).latestSeq > cursor)
  console.log(
    'Empty and existing migrations, repeat seed, controlled admin, guest reads and unattended simulator passed',
  )
  return { web, ca }
}

async function interruptRedis(web, ca, token) {
  const since = (await web.snapshot()).latestSeq
  const received = []
  const ws = new WebSocket('wss://127.0.0.1:18443/ws?matchId=demo&since=' + since, {
    ca,
    servername: 'localhost',
    headers: { host: 'localhost:18443' },
  })
  let ready = false
  ws.on('message', (data) => {
    const message = JSON.parse(data)
    if (message.type === 'ready') ready = true
    if (message.type === 'ball') received.push(message.seq)
  })
  try {
    await until(() => ready)
    compose('stop', 'redis')
    await sleep(2000)
    const hubs = new Set()
    for (let i = 0; i < 2; i++) {
      const res = await web.api('/api/ready', 503)
      hubs.add(res.hub)
    }
    assert.equal(hubs.size, 2)
    await web.api('/api/auth/login', 503, { body: {} })
    await web.api(match + '/chat', 503, { token, body: { text: 'Hello' } })
    assert.equal((await web.api('/api/health')).data, '{"status":"ok"}')
    await until(() => Number(sql(backlog)) >= 2)
    const pending = Number(sql(backlog))
    const last = (await web.snapshot()).latestSeq
    await until(() => received.at(-1) >= last)
    verifyHistory(await web.history(0), last)
    const recovery = performance.now()
    compose('start', 'redis')
    await until(() => sql(backlog) === '0')
    await until(async () => {
      const hubs = new Set()
      for (let i = 0; i < 2; i++) {
        const res = await web.api('/api/ready', undefined).catch(() => null)
        if (res) hubs.add(res.hub)
      }
      return hubs.size === 2
    })
    console.log('Redis interruption', {
      pending,
      restoredMs: Math.round(performance.now() - recovery),
    })
    await until(() => received.at(-1) > last)
    received.forEach((seq, i) => assert.equal(seq, since + i + 1))
    assert.equal(JSON.parse((await web.api(match + '/chat')).data).messages.length, 0)
  } finally {
    ws.close()
  }
}

async function restart(web, token) {
  const from = Number(sql(latest))
  compose('kill', '-s', 'SIGKILL', 'simulator')
  await until(() => Number(sql(latest)) >= from + 3)
  const recovery = JSON.parse(
    sql(
      `select json_agg(ms) from (select extract(epoch from created_at-lag(created_at) over(order by seq))*1000 ms from balls where match_id='demo' and seq>=${from}) d where ms is not null`,
    ),
  )
  console.log('Simulator process interruption with warm peer', recovery)
  assert(recovery.every((ms) => ms > 0 && ms <= 3000))
  compose('stop', 'simulator', 'simulator-standby')
  const before = Number(sql(latest))
  await sleep(4000)
  assert.equal((await web.snapshot()).latestSeq, before)
  assert.throws(() =>
    compose(
      'run',
      '--no-deps',
      '--rm',
      '-T',
      'tools',
      'node',
      'server/dist/simulate.js',
      '--status',
    ),
  )
  compose('start', 'simulator')
  await until(async () => (await web.snapshot()).latestSeq > before)
  const current = JSON.parse(
    compose('exec', '-T', 'simulator', 'node', 'server/dist/simulate.js', '--status'),
  )
  assert.equal(current.simulator, 'current')
  assert.equal((await web.history(before))[0].seq, before + 1)
  const gap = Number(
    sql(`select extract(epoch from max(created_at)-min(created_at))*1000 from balls
    where match_id='demo' and seq in (${before},${before + 1})`),
  )
  console.log('Both simulators deliberately stopped, persisted gap ms', gap)
  assert(gap >= 4000)
  // An imported history fixture exercises a read-only room, without sending.
  sql(`insert into chat_messages(match_id,game_id,user_id,display_name,text)
    select 'demo',1,id,name,'Archived message' from users where role='fan'`)
  const previous = await web.history(0)
  compose('down')
  stack.init()
  assert.match(stack.prepare(), /Existing demo preserved/)
  // Exercise the startup order where both dynamic addresses are allocated
  // before Caddy can claim the only address trusted for forwarding.
  compose('up', '-d', '--no-build', '--wait', '--wait-timeout', '90', 'redis', 'api-a', 'api-b')
  compose('up', '-d', '--no-build', '--wait', '--wait-timeout', '90')
  await until(async () => (await web.snapshot()).latestSeq > previous.length)
  const all = await web.history(0)
  verifyHistory(all, previous.length + 1)
  assert.deepEqual(all.slice(0, previous.length), previous)
  for (let i = 0; i < 2; i++) {
    await web.api('/api/ready')
    const board = JSON.parse((await web.api(match + '/leaderboard', 200, { token })).data)
    assert.equal(board.predictions[0].status, 'scored')
    assert.equal(
      JSON.parse((await web.api(match + '/chat')).data).messages[0].text,
      'Archived message',
    )
  }
  console.log(
    'Simulator resumed from',
    before,
    'and full restart preserved',
    previous.length,
    'deliveries, session, history and pick',
  )
}

async function restore(web) {
  compose('stop', 'simulator', 'simulator-standby')
  await until(() => sql(backlog) === '0')
  const state = sql(facts)
  const last = Number(sql(latest))
  verifyHistory(await web.history(0), last)
  const backup = stack.run(
    [
      'exec',
      '-T',
      'postgres',
      'pg_dump',
      '-Fc',
      '--no-acl',
      '--no-owner',
      '-U',
      'postgres',
      'krikbuzz',
    ],
    { maxBuffer: 32 * 1024 * 1024 },
  )
  compose('down')
  const fresh = lab.restore()
  fresh.init()
  fresh.run(
    [
      'exec',
      '-T',
      'postgres',
      'pg_restore',
      '--exit-on-error',
      '--no-owner',
      '--no-acl',
      '--role=krikbuzz_owner',
      '-U',
      'postgres',
      '-d',
      'krikbuzz',
    ],
    { input: backup },
  )
  assert.equal(fresh.sql(facts), state)
  assert.match(fresh.prepare(), /Existing demo preserved/)
  fresh.compose('up', '-d', '--no-build', '--wait', 'simulator')
  await until(() => Number(fresh.sql(latest)) > last)
  assert.equal(
    fresh.sql("select count(*)=max(seq) and min(seq)=1 from balls where match_id='demo'"),
    't',
  )
  console.log('Separate restored volume verified', {
    bytes: backup.length,
    last,
    resumed: Number(fresh.sql(latest)),
  })
}

try {
  const { web, ca } = await start()
  const token = await accountAndPrediction(stack, web, ca)
  await browserFailover(stack, web)
  await interruptRedis(web, ca, token)
  await restart(web, token)
  console.log('Starting 50 clients and ten reconnects')
  await stack.probe(ca, 'fanout')
  await restore(web)
  console.log('Local production rehearsal passed')
} finally {
  lab.close()
}
