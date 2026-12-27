import type { LiveScore, PublicBall } from '@krikbuzz/shared'

// A delivery's score belongs to its own innings, even when "after" has
// already switched sides. Illegal attempts reuse the next legal position.
export function deliveryLabel(ball: PublicBall) {
  const before = ball.score.legalBalls - Number(ball.isLegal)
  return Math.floor(before / 6) + '.' + ((before % 6) + 1)
}

export function displayOver(score: LiveScore, recent: PublicBall[]) {
  const innings = recent.filter((b) => b.gameId === score.gameId && b.innings === score.innings)
  const last = innings.at(-1)
  // The next prediction can open before we replace the completed strip.
  const complete = last?.overEnded === true
  const over = complete ? last.over : score.currentOver
  const balls = innings.filter((b) => b.over === over)
  return {
    over,
    complete,
    balls,
    remaining: 6 - balls.filter((b) => b.isLegal).length,
    total: balls.reduce((sum, b) => sum + b.totalRuns, 0),
  }
}
