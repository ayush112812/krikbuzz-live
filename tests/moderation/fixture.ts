import { setTimeout as delay } from 'node:timers/promises'
import { moderation } from '../../server/src/moderation.js'

export function hold() {
  let resolve!: () => void
  const promise = new Promise<void>((release) => {
    resolve = release
  })
  return { promise, resolve }
}

export const threat = 'I will find you and break your legs.'
// Exact test cases only. The production entry point never imports this file.
export function fixtureModerator() {
  return moderation(async (text, signal) => {
    const sample = /^Shot (\d+)$/.exec(text)
    const ms =
      text === 'Timeout fixture'
        ? 6000
        : text === 'Slow fixture'
          ? 1450
          : sample
            ? 120 + (Number(sample[1]) % 7) * 70
            : 80
    await delay(ms, undefined, { signal })
    if (text === 'Invalid fixture') return { decision: 'unknown' }
    return { decision: text === threat ? 'block' : 'allow' }
  })
}
