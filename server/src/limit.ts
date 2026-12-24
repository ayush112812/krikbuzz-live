import { createHmac, randomUUID } from 'node:crypto'
import type { RedisLink } from './redis.js'

// Use one Redis clock across processes. UUIDs distinguish simultaneous requests.
const reserve = `
local t = redis.call('TIME')
local now = tonumber(t[1])*1000 + math.floor(tonumber(t[2])/1000)
local key, window = KEYS[1], tonumber(ARGV[1])
redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
if redis.call('ZCARD', key) >= tonumber(ARGV[2]) then return 0 end
redis.call('ZADD', key, now, ARGV[3])
redis.call('PEXPIRE', key, window)
return 1`

export function slidingWindow(
  link: RedisLink,
  namespace: string,
  key: Uint8Array,
  scope: string,
  max: number,
  windowMs: number,
) {
  return async (subject: string) => {
    const id = createHmac('sha256', key)
      .update(scope + ':' + subject)
      .digest('hex')
    const result = await link.run((c) =>
      c.eval(reserve, {
        keys: ['krikbuzz:' + namespace + ':limit:' + scope + ':' + id],
        arguments: [String(windowMs), String(max), randomUUID()],
      }),
    )
    return result === 1
  }
}
