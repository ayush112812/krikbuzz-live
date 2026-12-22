import { expect, it } from 'vitest'
import { readConfig } from '../../server/src/config.js'

it('starts locally without an environment file or provider keys', () => {
  const config = readConfig({})
  expect(config.port).toBe(3000)
  expect(config.postgres.connectionString).toBe('postgresql://krikbuzz@127.0.0.1:15432/krikbuzz')
  expect(config.redisUrl).toBe('redis://127.0.0.1:6379')
  expect(readConfig({ PORT: '4311' }).port).toBe(4311)
})

it.each([
  ['PORT', '0'],
  ['PORT', '65536'],
  ['PORT', '3000junk'],
  ['PORT', '3e3'],
  ['DATABASE_URL', 'not-a-url'],
  ['DATABASE_URL', 'postgresql://krikbuzz_test@127.0.0.1:15433/krikbuzz_test'],
  ['DATABASE_URL', 'postgresql://krikbuzz@127.0.0.1:15432/krikbuzz?host=other'],
  ['DB_PASSWORD', ''],
  ['REDIS_URL', 'redis://remote.invalid:6379'],
  ['AI_ENABLED', 'true'],
  ['JWT_SECRET', 'short'],
])('rejects invalid %s without echoing its value', (key, value) => {
  expect(() => readConfig({ [key]: value })).toThrow(new Error('Invalid configuration for ' + key))
})

it('uses distinct ephemeral local keys and requires a configured production key', () => {
  expect(Buffer.from(readConfig({}).signingKey).equals(readConfig({}).signingKey)).toBe(false)
  expect(() => readConfig({ NODE_ENV: 'production' })).toThrow(
    'Invalid configuration for JWT_SECRET',
  )
})
