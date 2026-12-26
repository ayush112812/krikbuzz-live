import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { FastifyBaseLogger } from 'fastify'
import { databaseTimeout } from './transaction.js'
import { highWater, readBallBatch } from './replay.js'
import { readLeaderboard } from './predictions.js'
import { chatRoom } from './chat-room.js'
import { commentaryPage } from './enrichment.js'
import { summaries, correctedFailures } from './summaries.js'
import type { RealtimeOptions } from './realtime.js'
import type { Subscription } from './subscription.js'

export function dispatcher(
  live: NodePgDatabase,
  boardDb: NodePgDatabase,
  matchId: string,
  log: FastifyBaseLogger,
  { pollMs = 250, chatPollMs, hooks }: RealtimeOptions,
) {
  const fans = new Set<Subscription>()
  const chat = chatRoom(boardDb, matchId, fans, chatPollMs)
  let cursor: number | undefined
  let target = 0
  let pending = false
  let hinted = false
  let recovered = 0
  let readFailures = 0
  let timeouts = 0
  let running = false
  let failures = 0
  let lastLog = 0
  let timer: NodeJS.Timeout | undefined
  let boardPending = false
  let readingBoard = false
  let lastStandings = ''
  let summaryPosition = 0
  let readingSummaries = false
  let summaryTimer: NodeJS.Timeout | undefined
  async function refreshSummaries() {
    if (!fans.size || readingSummaries || cursor === undefined) return
    readingSummaries = true
    try {
      for (const row of await summaries(boardDb, matchId, undefined, summaryPosition)) {
        if (
          row.position === null ||
          (row.position !== summaryPosition + 1 &&
            !(await correctedFailures(boardDb, matchId, summaryPosition, row.position)))
        )
          throw new Error('Missing summary')
        const frame = JSON.stringify(row.event)
        for (const fan of fans) fan.summary(row.event.finalSeq, frame)
        summaryPosition = row.position
      }
    } catch {
      log.warn('Summary reconciliation failed')
    } finally {
      readingSummaries = false
    }
  }
  let position = 0
  let readingLines = false
  let lineFailures = 0
  let lines: NodeJS.Timeout | undefined

  // Read only committed terminal transitions. A slow enrichment read cannot
  // occupy the reserved live session or hold up the ball drain.
  async function refreshCommentary() {
    if (readingLines || !fans.size) return
    readingLines = true
    try {
      const page = await commentaryPage(boardDb, matchId, position)
      for (const { event, next } of page) {
        if (next !== position + 1) throw new Error('Missing enrichment')
        const frame = JSON.stringify(event)
        for (const fan of fans) fan.commentary(event.seq, frame)
        position = next
      }
    } catch {
      if (++lineFailures % 20 === 1) log.warn('Commentary reconciliation failed')
    } finally {
      readingLines = false
    }
  }

  // Coalesce over boundaries separately. A slow or failed ranking read must
  // neither delay the next ball nor cause that ball to be replayed.
  async function refreshBoard() {
    if (readingBoard || !boardPending || !fans.size) return
    readingBoard = true
    boardPending = false
    try {
      const board = await readLeaderboard(boardDb, matchId)
      if (!board || cursor === undefined || board.through > cursor) {
        boardPending = true
        return
      }
      const standings = board.leaderboard.length
        ? JSON.stringify([board.gameId, board.leaderboard])
        : ''
      if (standings === lastStandings) return
      lastStandings = standings
      const event = { type: 'leaderboard', matchId, ...board }
      const payload = JSON.stringify(event)
      const refresh = JSON.stringify({ ...event, leaderboard: null })
      for (const fan of fans) fan.leaderboard(board.through, payload, refresh)
    } catch {
      boardPending = true
      log.warn('Leaderboard unavailable, retrying on next poll')
    } finally {
      readingBoard = false
    }
  }

  function status() {
    return {
      recovered,
      readFailures,
      timeouts,
      latest: target,
      dispatched: cursor,
      lag: target - (cursor ?? target),
      fans: fans.size,
      chat: chat.status(),
      commentary: { position, failures: lineFailures },
    }
  }

  async function drain() {
    running = true
    try {
      while (fans.size && pending && cursor !== undefined) {
        pending = false
        const reconciling = !hinted
        hinted = false
        const latest = await highWater(live, matchId)
        if (latest === undefined) throw new Error('Match unavailable')
        target = Math.max(latest, target)
        while (fans.size && cursor < target) {
          await hooks?.dispatch?.(cursor, target)
          const batch = await readBallBatch(live, matchId, cursor, Math.min(target, cursor + 64))
          // readBallBatch verifies the entire page before cursor advancement.
          for (const ball of batch) {
            const payload = JSON.stringify(ball)
            for (const fan of fans) fan.offer(ball.seq, payload)
            if (reconciling) recovered++
            cursor = ball.seq
            if (ball.overEnded || ball.inningsEnded) boardPending = true
            hooks?.dispatched?.(cursor)
          }
        }
        if (boardPending) void refreshBoard()
        if (failures || performance.now() - lastLog > 30000) {
          log.info(status(), 'Delivery dispatcher progress')
          lastLog = performance.now()
        }
        failures = 0
      }
    } catch (error) {
      if (databaseTimeout(error)) timeouts++
      readFailures++
      if (++failures === 1 || failures % 20 === 0)
        log.warn({ ...status(), failures }, 'Delivery reconciliation failed, retrying on next poll')
    } finally {
      running = false
    }
  }

  // Coalesce hints that arrive during I/O. Only a fresh database read can
  // raise the committed target. The next tick also retries any failed read.
  function wake(seq?: number) {
    if (cursor === undefined || (seq !== undefined && seq <= cursor)) return
    if (seq !== undefined) hinted = true
    pending = true
    if (!running) void drain()
  }

  function captured(through: number, commentary = 0, summary = 0) {
    if (cursor === undefined) {
      // The first captured snapshot covers all earlier history. Other initial
      // reads may complete in reverse order, so each replay also covers cursor.
      cursor = through
      target = through
      timer = setInterval(wake, pollMs)
      position = commentary
      summaryPosition = summary
      summaryTimer = setInterval(refreshSummaries, 3000)
      lines = setInterval(refreshCommentary, 1000)
    } else if (through > cursor) wake()
    return Math.max(through, cursor)
  }

  return {
    fans,
    chat,
    wake,
    captured,
    refreshSummaries,
    status,
    stop: () => {
      clearInterval(timer)
      clearInterval(lines)
      clearInterval(summaryTimer)
      chat.stop()
    },
  }
}
