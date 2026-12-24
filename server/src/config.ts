import { randomBytes } from 'node:crypto'
import { z } from 'zod'

const localDatabase = 'postgresql://krikbuzz@127.0.0.1:15432/krikbuzz'
const localRedis = 'redis://127.0.0.1:6379'
const settings = z.object({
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
  JWT_SECRET: z.union([z.literal(''), z.string().trim().min(32)]).optional(),
})

export interface Config {
  port: number
  postgres: { connectionString: string; password: string }
  redisUrl: string
  namespace: string
}

export function readConfig(
  env: NodeJS.ProcessEnv,
): Config & { signingKey: Uint8Array; instance: string } {
  const parsed = settings.safeParse(env)
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path[0])
    throw new Error('Invalid configuration for ' + fields.join(', '))
  }
  const { PORT, DATABASE_URL, DB_PASSWORD, REDIS_URL, JWT_SECRET } = parsed.data
  if (!JWT_SECRET && env.NODE_ENV === 'production')
    throw new Error('Invalid configuration for JWT_SECRET')
  return {
    signingKey: JWT_SECRET ? Buffer.from(JWT_SECRET) : randomBytes(32),
    port: PORT,
    instance: parsed.data.INSTANCE_ID,
    namespace: parsed.data.REDIS_NAMESPACE,
    postgres: { connectionString: DATABASE_URL, password: DB_PASSWORD },
    redisUrl: REDIS_URL,
  }
}
