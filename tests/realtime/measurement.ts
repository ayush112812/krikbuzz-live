import { isDeepStrictEqual } from 'node:util'
import type { PublicBall } from '@krikbuzz/shared'
import type { Fan } from './fan.js'
import { distribution } from './loopback.js'
import { validLatency } from './session.js'

export type Commit = { seq: number; before: number; ack: number }

export function compare(
  fans: Fan[],
  expected: PublicBall[],
  times: Map<number, Commit>,
  replay = false,
) {
  const ledger = new Map(expected.map((ball) => [ball.seq, ball]))
  const upper: number[] = []
  const lower: number[] = []
  let slowest: { seq: number; upperMs: number; bracketMs: number } | undefined
  let actual = 0
  let missing = 0
  let duplicates = 0
  let outOfOrder = 0
  let invalid = 0
  for (const fan of fans) {
    const seen = new Set<number>()
    let highest = 0
    for (const receipt of fan.receipts) {
      const { ball, at } = receipt
      const reference = ledger.get(ball.seq)
      if (!reference) continue
      if (receipt.replay !== replay) {
        invalid++
        continue
      }
      actual++
      if (seen.has(ball.seq)) duplicates++
      if (ball.seq < highest) outOfOrder++
      highest = Math.max(highest, ball.seq)
      seen.add(ball.seq)
      if (!isDeepStrictEqual(ball, reference)) invalid++
      if (!replay) {
        const { before, ack } = times.get(ball.seq)!
        if (!slowest || at - before > slowest.upperMs)
          slowest = { seq: ball.seq, upperMs: at - before, bracketMs: ack - before }
        upper.push(at - before)
        lower.push(at - ack)
      }
    }
    missing += ledger.size - seen.size
  }
  const atLeastOneSecond = upper.filter((ms) => ms >= 1000).length
  const report = {
    clients: fans.length,
    deliveries: ledger.size,
    expected: fans.length * ledger.size,
    actual,
    missing,
    duplicates,
    outOfOrder,
    invalid,
    ...(!replay && {
      slowest,
      upperMs: distribution(upper),
      fromAckMs: distribution(lower),
      atLeastOneSecond,
    }),
  }
  const passed =
    !missing &&
    !duplicates &&
    !outOfOrder &&
    !invalid &&
    !atLeastOneSecond &&
    upper.every((ms, i) => validLatency(ms, lower[i]!))
  return { report, passed }
}
