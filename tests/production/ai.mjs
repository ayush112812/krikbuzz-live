import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rehearsal } from './stack.mjs'
import { client, match, until } from './client.mjs'

const lab = rehearsal(true)
const { run, compose, sql } = lab.main
const latest = () => Number(sql("select latest_seq from matches where id='demo'"))
const ready = () => Number(sql("select count(*) from balls where commentary_status='ready'"))
try {
  // Validate the fully merged network and secret configuration before building.
  if (!process.argv.includes('--config')) {
    compose('build', 'api-a', 'caddy')
    lab.main.init()
    lab.main.prepare()
    const tools = (...args) => compose('run', '--rm', '-T', '--no-deps', 'tools', 'node', ...args)
    tools('server/dist/ai-status.js', '--activate', 'summary')
    // Accelerate only the isolated setup. Use the real reducer and database time.
    tools(
      '--input-type=module',
      '-e',
      `
 import {drizzle} from 'drizzle-orm/node-postgres'
 import {openPool} from './server/dist/storage.js'
 import {readStorageConfig} from './server/dist/config.js'
 import {advanceMatch} from './server/dist/writer.js'
 const pool=openPool(readStorageConfig(process.env))
 const db=drizzle(pool)
 try{
 for(let i=0;i<360;i++){
 if((await pool.query('select innings from matches')).rows[0].innings===2)break
 await pool.query("update matches set next_due_at=clock_timestamp() where id='demo'")
 await advanceMatch(db,'demo','auto')
 }
 await pool.query('update matches set publish_after=latest_seq')
 }finally{await pool.end()}`,
    )
    const prior = latest()
    assert(prior > 0)
    compose(
      'up',
      '-d',
      '--no-build',
      '--wait',
      '--wait-timeout',
      '90',
      'redis',
      'provider',
      'commentary',
      'summary',
    )
    await until(() => sql('select status from innings_summaries') === 'ready')
    assert.equal(ready(), 0)
    compose('up', '-d', '--no-build', '--wait', '--wait-timeout', '90')
    const ca = run(['exec', '-T', 'caddy', 'cat', '/data/caddy/pki/authorities/local/root.crt'])
    const web = client(ca)
    await web.api('/api/ready')
    await until(() => ready() >= 2)
    assert.equal(
      sql('select count(*) from balls where seq<=' + prior + " and commentary_status<>'pending'"),
      '0',
    )
    const signup = await web.api('/api/auth/signup', 201, {
      body: { name: 'Mira', password: randomUUID(), email: randomUUID() + '@example.com' },
    })
    const token = JSON.parse(signup.data).token
    const hubs = new Set()
    for (let i = 0; i < 6; i++) {
      const r = await web.api(match + '/chat', i === 5 ? 429 : 201, {
        token,
        body: { text: 'What a shot!' },
      })
      hubs.add(r.hub)
    }
    assert.equal(hubs.size, 2)
    const account = await web.api('/api/auth/signup', 201, {
      body: { name: 'Fan', password: randomUUID(), email: randomUUID() + '@example.com' },
    })
    const second = JSON.parse(account.data).token
    await web.api(match + '/chat', 422, {
      token: second,
      body: { text: 'You are a worthless idiot.' },
    })
    for (let i = 0; i < 2; i++) {
      const question = await web.api(match + '/ask', 200, {
        body: { question: 'What is the current score?' },
      })
      const result = JSON.parse(question.data)
      assert(result.status === 'answered' && result.answer)
    }
    assert.deepEqual(
      sql(
        "select distinct feature,provider,model from ai_requests where outcome='ok' order by feature",
      ).split(/\r?\n/),
      [
        'ask|groq|openai/gpt-oss-120b',
        'commentary|cloudflare|@cf/ibm-granite/granite-4.0-h-micro',
        'moderation|groq|openai/gpt-oss-20b',
        'summary|groq|openai/gpt-oss-20b',
      ],
    )
    const diagnostic = JSON.parse(tools('server/dist/ai-status.js'))
    assert.equal(diagnostic.activation.length, 2)
    lab.main.stats()
    console.log(
      'AI profile, two hubs, four metered features, activation boundary and five-message burst passed',
      { prior, ready: ready() },
    )
    compose('stop', 'provider')
    const start = latest()
    await web.api(match + '/chat', 503, { token: second, body: { text: 'Great shot' } })
    await until(() => latest() >= start + 3)
    assert.equal(sql('select count(*) from chat_messages'), '5')
    assert.equal(
      sql("select count(*) from ai_requests where outcome='network' and input_tokens is null") !==
        '0',
      true,
    )
    const intervals = JSON.parse(
      sql(
        'select json_agg(ms) from (select extract(epoch from created_at-lag(created_at) over(order by seq))*1000 ms from balls where seq>=' +
          start +
          ') d where ms is not null',
      ),
    )
    console.log('Persisted intervals during provider outage in ms', intervals)
    assert(intervals.length >= 3 && intervals.every((ms) => ms > 0 && ms <= 3000))
    await web.api('/api/ready')
    compose('start', 'provider')
    await until(
      () => sql('select commentary_status from balls where seq=' + (start + 1)) === 'ready',
      45000,
    )
    const before = latest()
    compose('stop', 'commentary', 'summary')
    await until(() => latest() >= before + 2)
    console.log(
      'Provider outage, recovery and worker stop preserved scoring and kept chat closed on failure',
    )
  }
} finally {
  lab.close()
}
