import { activate } from './recovery.js'
import { drizzle } from 'drizzle-orm/node-postgres'
import { recentBalls } from './cache.js'
import { commentaryStatus, configuredWorker, runOne, runWorker } from './commentary.js'
import { readStorageConfig } from './config.js'
import { redisLink } from './redis.js'
import { openPool } from './storage.js'

async function main() {
  const args = process.argv.slice(2)
  const status = args.length === 1 && args[0] === '--status'
  const single = args.length === 2 && args[0] === '--seq' && /^[1-9]\d{0,8}$/.test(args[1]!)
  if (args.length && !status && !single) throw new Error('Invalid arguments')
  const settings = status ? undefined : configuredWorker(process.env)
  if (!settings && !status) {
    console.info('Commentary disabled')
    return
  }
  const config = readStorageConfig(process.env, 'commentary')
  const pool = openPool(config, Math.min(4, settings?.concurrency ?? 1))
  const db = drizzle(pool)
  const commands = redisLink(config.redisUrl)
  const stop = new AbortController()
  for (const event of ['SIGINT', 'SIGTERM', 'disconnect']) process.once(event, () => stop.abort())
  try {
    if (!settings) return console.info(JSON.stringify(await commentaryStatus(db)))
    const cache = recentBalls(commands, config.namespace)
    if (process.env.AI_PROFILE === 'continuous') {
      if (!single && settings.concurrency < 2) throw new Error('Reserve one live lane')
      settings.afterSeq = await activate(db, 'commentary')
    }
    await commands.start()
    if (single) {
      const result = await runOne(
        db,
        settings,
        stop.signal,
        cache,
        Number(args[1]),
        settings.afterSeq !== undefined,
      )
      console.info(JSON.stringify(result))
      if (result.kind !== 'ready') process.exitCode = 1
    } else await runWorker(db, settings, stop.signal, cache)
  } finally {
    await commands.close()
    await pool.end()
  }
}

main().catch(() => {
  console.error('Commentary could not run. Check configuration, storage and arguments.')
  process.exitCode = 1
})
