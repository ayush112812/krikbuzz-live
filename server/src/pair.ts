import { fork } from 'node:child_process'
import { readConfig } from './config.js'

// Only these two API children inherit the same temporary secret. Keep it out of
// arguments, logs, Vite and the independently managed simulator and publisher.
function start() {
  const env = process.env
  const a = readConfig(env)
  const b = readConfig({
    ...env,
    PORT: env.PORT_B ?? '3001',
    INSTANCE_ID: env.INSTANCE_ID_B ?? 'api-b',
  })
  if (a.port === b.port || a.instance === b.instance) throw new Error('Duplicate API settings')
  const secret = env.JWT_SECRET || Buffer.from(a.signingKey).toString('base64url')
  const children = [a, b].map((config) => {
    const { instance, port } = config
    const child = fork(new URL('./main.ts', import.meta.url), {
      execArgv: ['--import', 'tsx'],
      env: { ...env, JWT_SECRET: secret, PORT: String(port), INSTANCE_ID: instance },
    })
    child.on('exit', (code) => {
      if (code) console.warn('API exited', instance, code)
    })
    return child
  })
  function stop() {
    for (const child of children) if (child.connected) child.disconnect()
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

try {
  start()
} catch {
  console.error('Check both local API ports and instance identifiers')
  process.exitCode = 1
}
