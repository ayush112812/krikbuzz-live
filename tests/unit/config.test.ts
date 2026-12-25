import { expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { readConfig, readStorageConfig } from '../../server/src/config.js'

it('starts locally without an environment file or provider keys', () => {
  const config = readConfig({})
  expect(config.port).toBe(3000)
  expect(config.host).toBe('127.0.0.1')
  expect(readConfig({ TRUSTED_PROXY: '172.30.239.2' }).trustedProxy).toBeUndefined()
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

const deployed = {
  NODE_ENV: 'production',
  PORT: '3000',
  INSTANCE_ID: 'api-b',
  DATABASE_URL: 'postgresql://krikbuzz@postgres:5432/krikbuzz',
  DB_PASSWORD: randomBytes(32).toString('hex'),
  REDIS_URL: 'redis://redis:6379',
  REDIS_NAMESPACE: 'match',
  TRUSTED_PROXY: '172.30.239.2',
  JWT_SECRET: randomBytes(32).toString('hex'),
  AI_ENABLED: 'false',
  CHAT_MODERATION_PROVIDER: 'off',
}

it('requires independent approval, spend limits and file-only credentials for active production AI', () => {
  const enabled = {
    ...deployed,
    AI_ENABLED: 'true',
    AI_PROFILE: 'continuous',
    AI_SPENDING_APPROVED: 'yes',
    AI_GROQ_DAILY_CENTS: '20',
    AI_CLOUDFLARE_DAILY_CENTS: '25',
    ASK_PROVIDER: 'groq',
  }
  expect(readConfig(enabled).port).toBe(3000)
  for (const override of [
    { AI_PROFILE: undefined },
    { AI_SPENDING_APPROVED: 'no' },
    { AI_CLOUDFLARE_DAILY_CENTS: '0' },
    { AI_GROQ_DAILY_CENTS: 'ten' },
    { GROQ_API_KEY: 'invalid' },
    { CLOUDFLARE_API_TOKEN: 'invalid' },
    { ASK_PROVIDER: 'other' },
  ]) {
    expect(() => readConfig({ ...enabled, ...override })).toThrow('Invalid')
  }
})

it('limits proxy trust to the production peer and keeps signing keys out of workers', () => {
  const config = readConfig(deployed)
  expect(config.host).toBe('0.0.0.0')
  expect(config.trustedProxy).toBe(deployed.TRUSTED_PROXY)
  expect(config.instance).toBe('api-b')
  const owner = { ...deployed, DATABASE_URL: 'postgresql://krikbuzz_owner@postgres:5432/krikbuzz' }
  expect(() => readConfig(owner)).toThrow('DATABASE_URL')
  expect(readStorageConfig(owner, 'migration').postgres.connectionString).toBe(owner.DATABASE_URL)
  expect(readStorageConfig({ ...deployed, JWT_SECRET: undefined })).not.toHaveProperty('signingKey')
  for (const field of Object.keys(deployed))
    expect(() => readConfig({ ...deployed, [field]: undefined })).toThrow('Invalid')
  expect(() => readConfig({ ...deployed, JWT_SECRET: deployed.DB_PASSWORD })).toThrow('JWT_SECRET')
})

it.each([
  ['DB_PASSWORD', 'local-app'],
  ['JWT_SECRET', 'a'.repeat(64)],
  ['DATABASE_URL', 'postgresql://krikbuzz_test@127.0.0.1:15433/krikbuzz_test'],
  ['DATABASE_URL', deployed.DATABASE_URL + '?host=elsewhere'],
  ['REDIS_URL', 'redis://127.0.0.1:56379'],
  ['TRUSTED_PROXY', '0.0.0.0/0'],
  ['CHAT_MODERATION_PROVIDER', 'groq'],
])('rejects unsafe production %s', (field, value) => {
  expect(() => readConfig({ ...deployed, [field]: value })).toThrow('Invalid')
})
