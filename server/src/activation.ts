import { readFileSync } from 'node:fs'

export function activation(env: NodeJS.ProcessEnv) {
  return (
    env.NODE_ENV === 'production' &&
    env.AI_ENABLED === 'true' &&
    env.AI_PROFILE === 'continuous' &&
    env.AI_SPENDING_APPROVED === 'yes'
  )
}

export function serverKey(env: NodeJS.ProcessEnv, name: 'GROQ_API_KEY' | 'CLOUDFLARE_API_TOKEN') {
  if (env.AI_PROFILE === 'continuous' && env.AI_SPENDING_APPROVED !== 'yes')
    throw new Error('Missing spending approval')
  if (env.NODE_ENV !== 'production') return env[name]?.trim()
  if (!activation(env) || env[name]) throw new Error('Expected private AI configuration')
  const key = readFileSync(
    '/run/secrets/' + (env.COMMENTARY_OPT_IN === 'yes' ? 'commentary_key' : name.toLowerCase()),
    'utf8',
  ).trim()
  if (!/^[\x21-\x7e]{24,512}$/.test(key)) throw new Error('Invalid credential file')
  return key
}
