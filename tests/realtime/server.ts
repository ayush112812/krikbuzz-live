import { drizzle } from 'drizzle-orm/node-postgres'
import { createApp } from '../../server/src/app.js'
import { openPool } from '../../server/src/storage.js'
import { fixture, verifyDatabase } from '../fixture.js'

// Only the generated test schema and the ephemeral loopback address cross process boundaries.
async function serve() {
  const schema = process.argv[2]
  if (!process.send || !schema || !/^simulation_[a-f0-9]{32}$/.test(schema))
    throw new Error('Expected an isolated test schema')
  const pool = openPool(fixture)
  pool.options.options = '-c search_path=' + schema
  const check = () => verifyDatabase(pool)
  const app = createApp({ db: drizzle(pool), check, close: () => pool.end() }, false)
  try {
    await check()
    const origin = await app.listen({ host: '127.0.0.1', port: 0 })
    process.once('disconnect', () => void app.close())
    process.send(origin)
  } catch (error) {
    await app.close()
    throw error
  }
}

serve().catch(() => {
  console.error('Isolated API startup failed')
  process.exitCode = 1
})
