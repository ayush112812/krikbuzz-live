import assert from 'node:assert/strict'
import { chatHistory, chatMessage, type ChatMessage } from '@krikbuzz/shared'
import { readChat } from '../../server/src/chat.js'
import { threat } from '../moderation/fixture.js'
import type { Cluster } from './cluster.js'
import type { Fan } from './fan.js'
import { distribution } from './loopback.js'

// The incident run injects four additional malformed reviews. Both the
// live and returning readers must see the same exact committed prefix.
const incident = process.argv.includes('--summary=incident')
export const expectedChatMessages = incident ? 277 : 281

const endpoint = '/api/matches/demo/chat'
export async function recoverChat(origin: string, guest: Fan) {
  let position = guest.chat.at(-1)?.message.position ?? 0
  const recovered: ChatMessage[] = []
  for (;;) {
    const reply = await fetch(origin + endpoint + '?since=' + position, {
      signal: AbortSignal.timeout(3000),
    })
    assert.equal(reply.status, 200)
    const page = chatHistory.parse(await reply.json())
    for (const message of page.messages) {
      assert.equal(message.position, ++position)
      recovered.push(message)
    }
    if (!page.hasMore) return recovered
  }
}

export function chatLoad(c: Cluster, origins: string[], tokens: string[]) {
  const pending: Promise<void>[] = []
  const accepted = new Map<number, { start: number; ack: number; message: ChatMessage }>()
  let invalid = 0
  let failed = 0,
    blocked = 0,
    timeouts = 0,
    slow = 0
  async function submit(round: number, i: number) {
    const n = round * 6 + i
    const text =
      i === 0 && round % 5 === 0
        ? threat
        : i === 1 && round % 10 === 0
          ? 'Timeout fixture'
          : i === 2 && round % 7 === 0
            ? 'Slow fixture'
            : incident && i === 3 && round % 10 === 0
              ? 'Invalid fixture'
              : 'Shot ' + n
    const start = performance.now()
    const response = await fetch(origins[(round + i) % 2] + endpoint, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + tokens[n % tokens.length],
        'content-type': 'application/json',
      },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(7000),
      redirect: 'error',
    })
    const body = await response.json()
    if (text === threat) {
      assert.equal(response.status, 422)
      blocked++
      return
    }
    if (text === 'Invalid fixture') {
      assert.equal(response.status, 503)
      invalid++
      return
    }
    if (text === 'Timeout fixture') {
      assert.equal(response.status, 503)
      timeouts++
      return
    }
    assert.equal(response.status, 201)
    const message = chatMessage.parse(body)
    assert.equal(message.text, text)
    if (text === 'Slow fixture') slow++
    accepted.set(message.id, { start, ack: performance.now(), message })
  }
  return {
    offer(round: number) {
      // Six simultaneous submissions for each of the first 49 commits.
      for (let i = 0; i < 6; i++)
        pending.push(
          submit(round, i).catch(() => {
            failed++
          }),
        )
    },
    async verify() {
      await Promise.all(pending)
      assert.equal(invalid, incident ? 4 : 0)
      assert.deepEqual(
        { failed, blocked, timeouts, slow, accepted: accepted.size },
        { failed: 0, blocked: 9, timeouts: 4, slow: 7, accepted: expectedChatMessages },
      )
      const history: ChatMessage[] = []
      for (;;) {
        const page = await readChat(c.db, 'demo', history.length)
        history.push(...page.messages)
        if (!page.hasMore) break
      }
      assert.equal(history.length, accepted.size)
      const broadcast: number[] = [],
        afterAck: number[] = []
      for (const fan of c.fans) {
        assert.deepEqual(
          fan.chat.map((r) => r.message),
          history,
        )
        for (const { message, at } of fan.chat) {
          const receipt = accepted.get(message.id)!
          assert.deepEqual(receipt.message, message)
          broadcast.push(at - receipt.start)
          afterAck.push(at - receipt.ack)
        }
      }
      return {
        attempts: pending.length,
        invalid,
        accepted: accepted.size,
        blocked,
        timeouts,
        slow,
        receipts: broadcast.length,
        acceptanceMs: distribution([...accepted.values()].map((r) => r.ack - r.start)),
        broadcastMs: distribution(broadcast),
        relativeToAckMs: distribution(afterAck),
      }
    },
  }
}
