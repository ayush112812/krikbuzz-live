import {
  liveScore,
  matchSnapshot,
  publicBall,
  scorecard,
  liveScoreFromSnapshot,
} from '@krikbuzz/shared'
import type { Match } from './live.js'

const fields = matchSnapshot.shape
// This strict projection is the entire offline payload. Session, messages,
// leaderboard, picks, recaps and questions have no place in this record.
const record = matchSnapshot.pick({ title: true, lastBallAt: true }).extend({
  version: fields.latestSeq,
  epoch: fields.latestSeq,
  savedAt: fields.lastBallAt.unwrap(),
  matchId: fields.id,
  seq: fields.latestSeq,
  score: liveScore,
  cards: fields.scorecard.shape.innings,
  recent: fields.recentBalls,
  previous: fields.previousResult,
  finalBall: publicBall.nullable(),
})
type Saved = ReturnType<typeof record.parse>

export function decode(value: unknown): Saved | undefined {
  const result = record.safeParse(value)
  if (!result.success) return
  const item = result.data
  const { version, matchId, seq, cards, score, recent, previous, finalBall, lastBallAt } = item
  const active = cards.at(-1)!
  const deliveries = cards.reduce((n, c) => n + c.deliveries, 0)
  if (
    version !== 1 ||
    matchId !== 'demo' ||
    cards.length !== score.innings ||
    deliveries > seq ||
    (score.gameId === 1 && deliveries !== seq) ||
    (seq === 0) !== (lastBallAt === null) ||
    recent.length !== Math.min(24, deliveries) ||
    recent.some(
      (b, i) =>
        b.matchId !== matchId ||
        b.gameId !== score.gameId ||
        b.seq !== seq - recent.length + i + 1 ||
        b.gameEnded,
    ) ||
    (previous?.gameId ?? 0) !== score.gameId - 1 ||
    (finalBall &&
      (!finalBall.gameEnded ||
        finalBall.matchId !== matchId ||
        finalBall.gameId !== previous?.gameId ||
        finalBall.result !== previous.result ||
        finalBall.seq !== seq - deliveries)) ||
    (recent.length && recent.at(-1)!.createdAt !== lastBallAt)
  )
    return
  for (const [i, card] of cards.entries()) {
    const extras = Object.values(card.extras).reduce((a, b) => a + b, 0)
    if (
      card.innings !== i + 1 ||
      !!card.crease !== (card === active) ||
      card.target !== (i === 0 ? null : cards[0]!.runs + 1) ||
      card.batting.length < 2 ||
      card.fallOfWickets.length !== card.wickets ||
      card.batting.reduce((n, b) => n + b.runs, extras) !== card.runs ||
      card.bowling.reduce((n, b) => n + b.legalBalls, 0) !== card.legalBalls ||
      JSON.stringify(scorecard(card)) !== JSON.stringify(card)
    )
      return
  }
  try {
    const expected = liveScoreFromSnapshot({
      ...score,
      ...active,
      ...active.crease!,
      currentOver: active.currentOver!,
      scorecard: { innings: cards },
    })
    if (JSON.stringify(expected) !== JSON.stringify(score)) return
  } catch {
    return
  }
  return item
}

const table = 'scorecards'
function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('krikbuzz', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(table)
    request.onerror = request.onblocked = () => reject(new Error('Storage unavailable'))
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close()
      resolve(request.result)
    }
  })
}

function transact(db: IDBDatabase, write?: (current: Saved | undefined) => Saved | undefined) {
  return new Promise<Saved | undefined>((resolve, reject) => {
    const tx = db.transaction(table, write ? 'readwrite' : 'readonly')
    const store = tx.objectStore(table)
    const request = store.get('demo')
    let saved: Saved | undefined
    request.onsuccess = () => {
      saved = decode(request.result)
      if (!write) return
      const next = write(saved)
      if (next) {
        try {
          store.put(next, 'demo')
        } catch {
          tx.abort()
          return
        }
        saved = next
      }
    }
    tx.oncomplete = () => resolve(saved)
    tx.onabort = () => reject(new Error('Scorecard unavailable'))
  })
}

export async function openScorecards() {
  const db = await open()
  const saved = await transact(db)
  let epoch = saved?.epoch ?? 0
  return {
    saved,
    close: () => db.close(),
    async save(match: Match, reset: boolean) {
      const { title, seq, score, cards, recent, previous, finalBall, lastBallAt } = match
      const next = decode({
        version: 1,
        matchId: 'demo',
        epoch: reset ? epoch + 1 : epoch,
        savedAt: new Date().toISOString(),
        title,
        seq,
        score,
        cards,
        recent,
        previous,
        finalBall,
        lastBallAt,
      })
      if (!next) throw new Error('Inconsistent scorecard')
      // Compare and put in one serialized transaction across tabs. A 4409
      // starts a new history. An older tab cannot resurrect the old high cursor.
      const stored = await transact(db, (current) => {
        if (current && (current.epoch !== epoch || (!reset && current.seq >= seq))) return
        return next
      })
      if (stored === next) epoch = next.epoch
      return stored?.epoch === epoch && stored.seq === seq ? stored.savedAt : null
    },
  }
}

export async function prepareShell() {
  if (!('serviceWorker' in navigator)) return false
  await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })
  const { active } = await navigator.serviceWorker.ready
  return active?.scriptURL === new URL('/sw.js', location.href).href
}
