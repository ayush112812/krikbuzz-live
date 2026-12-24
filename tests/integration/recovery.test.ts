import { expect, it } from 'vitest'
import { recovery } from '../realtime/recovery.js'

it('resumes in both directions over innings and games, evacuates a stopped hub and rejoins after restart', async () => {
  expect(await recovery()).toMatchObject({
    aToB: 5,
    bToA: 5,
    evacuated: 10,
    freshOnA: 2,
    unexpectedCloses: 0,
    backlog: 0,
  })
}, 90000)
