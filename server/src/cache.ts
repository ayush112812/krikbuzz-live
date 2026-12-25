import { createHash } from 'node:crypto'
import { publicBall, type PublicBall } from '@krikbuzz/shared'
import { and, asc, eq, gt, lte } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { balls } from './schema.js'
import { channel, type RedisLink } from './redis.js'

export const capacity = 1000
export function cacheKeys(namespace: string, id: string) {
  const prefix = channel(namespace) + ':' + id
  return { index: prefix + ':seq', data: prefix + ':data', lease: prefix + ':lease' }
}

// Keep a compact, authoritative check on immutable facts. Commentary is compared
// separately against its current columns, so a stale cache cannot mask a change.
export function digest(ball: PublicBall) {
  return createHash('sha256')
    .update(JSON.stringify({ ...ball, commentary: null, commentaryStatus: 'pending' }))
    .digest('hex')
}

const store = `
local index, data, lease = KEYS[1], KEYS[2], KEYS[3]
local seq, payload, limit, token = ARGV[1], ARGV[2], tonumber(ARGV[3]), ARGV[4]
if token ~= '' and redis.call('GET', lease) ~= token then return 0 end
local previous = redis.call('HGET', data, seq)
-- One key may have been evicted independently. Discard an orphaned structure.
if redis.call('ZCARD', index) ~= redis.call('HLEN', data) then
  redis.call('DEL', index, data)
end
if previous and ARGV[5] ~= 'ready' then
  local ok, ball = pcall(cjson.decode, previous)
  if ok and type(ball) == 'table' and (ball.commentaryStatus == 'ready' or ball.commentaryStatus == 'failed') then payload = previous end
end
redis.call('ZADD', index, seq, seq)
redis.call('HSET', data, seq, payload)
local expired = redis.call('ZRANGE', index, 0, -limit - 1)
for _, member in ipairs(expired) do
  redis.call('ZREM', index, member)
  redis.call('HDEL', data, member)
end
redis.call('EXPIRE', index, 86400)
redis.call('EXPIRE', data, 86400)
if token ~= '' then redis.call('PUBLISH', ARGV[6], ARGV[7]) end
return 1`

const range = `
local ids = redis.call('ZRANGEBYSCORE', KEYS[1], ARGV[1], ARGV[2], 'WITHSCORES', 'LIMIT', 0, tonumber(ARGV[3])+1)
if #ids ~= 2 * tonumber(ARGV[3]) then return {} end
local result = {}
for i = 1, #ids, 2 do
  if ids[i] ~= ids[i+1] or tonumber(ids[i]) ~= tonumber(ARGV[1]) + (i-1)/2 then return {} end
  local value = redis.call('HGET', KEYS[2], ids[i])
  if not value then return {} end
  table.insert(result, value)
end
return result`

export function recentBalls(link: RedisLink, namespace: string) {
  let hits = 0
  let misses = 0
  async function write(ball: PublicBall, token = '') {
    const { matchId, seq } = ball
    const { index, data, lease } = cacheKeys(namespace, matchId)
    const result = await link.run((c) =>
      c.eval(store, {
        keys: [index, data, lease],
        arguments: [
          String(seq),
          JSON.stringify(ball),
          String(capacity),
          token,
          ball.commentaryStatus,
          channel(namespace),
          JSON.stringify({ matchId, seq }),
        ],
      }),
    )
    if (result !== 1) throw new Error('Publication ownership expired')
  }

  async function read(db: NodePgDatabase, id: string, since: number, through: number) {
    const count = through - since
    if (count <= 0 || count > capacity) return
    const { index, data } = cacheKeys(namespace, id)
    try {
      const raw = await link.run(
        (c) =>
          c.eval(range, {
            keys: [index, data],
            arguments: [String(since + 1), String(through), String(count)],
          }),
        120,
      )
      if (!Array.isArray(raw) || raw.length !== count) throw new Error('Cache miss')
      const page = raw.map((item, i) => {
        if (typeof item !== 'string') throw new Error('Missing payload')
        const ball = publicBall.parse(JSON.parse(item))
        if (ball.matchId !== id || ball.seq !== since + i + 1) throw new Error('Wrong delivery')
        return ball
      })
      const facts = await db
        .select({
          seq: balls.seq,
          digest: balls.publicationDigest,
          commentary: balls.commentary,
          status: balls.commentaryStatus,
        })
        .from(balls)
        .where(and(eq(balls.matchId, id), gt(balls.seq, since), lte(balls.seq, through)))
        .orderBy(asc(balls.seq))
        .limit(count)
      if (
        facts.length !== count ||
        facts.some((row, i) => {
          const ball = page[i]!
          return (
            row.seq !== ball.seq ||
            row.digest !== digest(ball) ||
            row.commentary !== ball.commentary ||
            row.status !== ball.commentaryStatus
          )
        })
      )
        throw new Error('Stale delivery')
      hits++
      return page
    } catch {
      misses++
      return undefined
    }
  }
  async function enrich(ball: PublicBall) {
    const { index, data } = cacheKeys(namespace, ball.matchId)
    await link.run((c) =>
      c.eval(
        `
      if redis.call('ZSCORE', KEYS[1], ARGV[1]) == ARGV[1] and redis.call('HEXISTS', KEYS[2], ARGV[1]) == 1 then
        local ok, prior = pcall(cjson.decode, redis.call('HGET',KEYS[2],ARGV[1]))
        if ok and type(prior)=='table' and prior.commentaryStatus=='ready' and ARGV[3]~='ready' then return 0 end
        return redis.call('HSET', KEYS[2], ARGV[1], ARGV[2])
      end
      return 0`,
        {
          keys: [index, data],
          arguments: [String(ball.seq), JSON.stringify(ball), ball.commentaryStatus],
        },
      ),
    )
  }
  return { write, read, enrich, status: () => ({ hits, misses }) }
}
export type RecentBalls = ReturnType<typeof recentBalls>
