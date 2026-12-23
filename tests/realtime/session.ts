type Trace = {
  receipts: readonly { ball: { seq: number }; replay: boolean; at: number }[]
  cursors: readonly number[]
  cursor: number
  errors: number
  unexpectedCloses: number
}

export type Interruption = { since: number; through: number }

// Compare arrival order directly, before selecting any latency or replay windows.
// The expected end comes from the independent ledger, never the last receipt.
export function completeSession(
  fan: Trace,
  since: number,
  end: number,
  interruptions: Interruption[] = [],
) {
  if (
    fan.errors ||
    fan.unexpectedCloses ||
    fan.cursor !== end ||
    fan.receipts.length !== end - since ||
    fan.cursors.length !== 1 + interruptions.length ||
    fan.cursors[0] !== since ||
    interruptions.some((gap, i) => fan.cursors[i + 1] !== gap.since)
  )
    return false
  return fan.receipts.every(({ ball, replay, at }, i) => {
    const seq = since + i + 1
    const expectedReplay = interruptions.some((gap) => seq > gap.since && seq <= gap.through)
    return ball.seq === seq && replay === expectedReplay && Number.isFinite(at) && at >= 0
  })
}

export function validLatency(upper: number, fromAck: number) {
  // The receipt may precede our observation of the acknowledgement.
  return (
    Number.isFinite(upper) &&
    upper >= 0 &&
    upper < 1000 &&
    Number.isFinite(fromAck) &&
    fromAck <= upper
  )
}
