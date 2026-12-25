import { randomBytes } from 'node:crypto'
import { activation } from './activation.js'
import { z } from 'zod'

const localDatabase = 'postgresql://krikbuzz@127.0.0.1:15432/krikbuzz'
const localRedis = 'redis://127.0.0.1:6379'
const local = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).optional(),
  PORT: z
    .string()
    .regex(/^[1-9]\d{0,4}$/)
    .transform(Number)
    .pipe(z.number().max(65535))
    .default(3000),
  INSTANCE_ID: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,32}$/)
    .default('api'),
  REDIS_NAMESPACE: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,64}$/)
    .default('local'),
  DATABASE_URL: z.literal(localDatabase).default(localDatabase),
  DB_PASSWORD: z.string().min(1).default('local-app'),
  REDIS_URL: z.literal(localRedis).default(localRedis),
  AI_ENABLED: z.literal('false').default('false'),
})

// Only the Compose service names are valid. Keep URL options, credentials and
// the isolated test database out of the production connection strings.
const secret = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .refine((s) => new Set(s).size >= 8)
const production = local.extend({
  DATABASE_URL: z.literal('postgresql://krikbuzz@postgres:5432/krikbuzz'),
  DB_PASSWORD: secret,
  REDIS_URL: z.literal('redis://redis:6379'),
  REDIS_NAMESPACE: local.shape.REDIS_NAMESPACE.removeDefault(),
  AI_ENABLED: z.literal('false'),
  CHAT_MODERATION_PROVIDER: z.literal('off'),
})
const migration = production.extend({
  DATABASE_URL: z.literal('postgresql://krikbuzz_owner@postgres:5432/krikbuzz'),
})
const localKey = z.union([z.literal(''), z.string().trim().min(32)]).optional()
const proxy = z.object({
  PORT: z.literal('3000'),
  INSTANCE_ID: z.enum(['api-a', 'api-b']),
  TRUSTED_PROXY: z.literal('172.30.239.2'),
})

export interface Config {
  port: number
  postgres: { connectionString: string; password: string }
  redisUrl: string
  namespace: string
}

export function readStorageConfig(
  env: NodeJS.ProcessEnv,
  purpose: 'runtime' | 'migration' | 'commentary' = 'runtime',
) {
  const schema = purpose === 'migration' ? migration : production
  const approved = activation(env) && purpose !== 'migration'
  if (
    env.NODE_ENV === 'production' &&
    !approved &&
    (env.AI_ENABLED === 'true' || (env.ASK_PROVIDER && env.ASK_PROVIDER !== 'off'))
  )
    throw new Error('Invalid AI activation')
  if (approved) {
    const spend = z.string().regex(/^[1-9]\d{0,8}$/)
    if (
      !spend.safeParse(env.AI_GROQ_DAILY_CENTS).success ||
      !spend.safeParse(env.AI_CLOUDFLARE_DAILY_CENTS).success ||
      env.GROQ_API_KEY ||
      env.CLOUDFLARE_API_TOKEN
    )
      throw new Error('Invalid production AI limits or credentials')
  }
  const base = approved
    ? production.extend({
        AI_ENABLED: z.literal('true'),
        CHAT_MODERATION_PROVIDER: z.enum(['off', 'groq']),
        ASK_PROVIDER: z.enum(['off', 'groq']).optional(),
      })
    : env.NODE_ENV === 'production'
      ? schema
      : local
  const parsed = (
    purpose === 'commentary'
      ? base.extend({ AI_ENABLED: z.enum(['true', 'false']).default('false') })
      : base
  ).safeParse(env)
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path[0])
    throw new Error('Invalid configuration for ' + fields.join(', '))
  }
  const { PORT, DATABASE_URL, DB_PASSWORD, REDIS_URL } = parsed.data
  return {
    port: PORT,
    instance: parsed.data.INSTANCE_ID,
    namespace: parsed.data.REDIS_NAMESPACE,
    postgres: { connectionString: DATABASE_URL, password: DB_PASSWORD },
    redisUrl: REDIS_URL,
  }
}

export function readConfig(env: NodeJS.ProcessEnv) {
  const deployed = env.NODE_ENV === 'production'
  const key = (deployed ? secret : localKey).safeParse(env.JWT_SECRET)
  if (!key.success || (deployed && key.data === env.DB_PASSWORD))
    throw new Error('Invalid configuration for JWT_SECRET')
  const config = readStorageConfig(env)
  const peer = deployed ? proxy.safeParse(env) : undefined
  if (peer && !peer.success) throw new Error('Invalid production API or proxy settings')
  return {
    ...config,
    host: deployed ? '0.0.0.0' : '127.0.0.1',
    trustedProxy: peer?.data.TRUSTED_PROXY,
    signingKey: key.data ? Buffer.from(key.data) : randomBytes(32),
  }
}
