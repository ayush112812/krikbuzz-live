import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'

// Write once, outside the release directory. Never print or replace a secret.
const [, , path, hostname, release] = process.argv
if (
  !path ||
  !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(release ?? '') ||
  !(
    hostname === 'localhost' ||
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(hostname ?? '')
  )
)
  throw new Error('Supply a new file path, lowercase hostname and release tag')
const lines = [
  'KB_HOST=' + hostname,
  'KB_RELEASE=' + release,
  'KB_NAMESPACE=match_' + randomBytes(8).toString('hex'),
]
for (const field of ['POSTGRES_PASSWORD', 'OWNER_PASSWORD', 'DB_PASSWORD', 'JWT_SECRET'])
  lines.push('KB_' + field + '=' + randomBytes(32).toString('hex'))
writeFileSync(path, lines.join('\n') + '\n', { mode: 0o600, flag: 'wx' })
