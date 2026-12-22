import { createApp } from '../server/src/app.js'
import { createStorage } from '../server/src/storage.js'
import { fixture, testPool } from './fixture.js'

const pool = await testPool()
await pool.end()
const app = createApp(createStorage(fixture), false)
await app.listen({ host: '127.0.0.1', port: fixture.port })
process.once('SIGTERM', () => void app.close())
process.once('SIGINT', () => void app.close())
