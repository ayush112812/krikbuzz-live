import {
  chatEvent,
  inningsSummary,
  type InningsSummary,
  commentaryEvent,
  type CommentaryEvent,
  chatSync,
  type ChatMessage,
  leaderboardEvent,
  publicBall,
  socketReady,
  type LeaderboardEvent,
  type PublicBall,
} from '@krikbuzz/shared'
import { once } from 'node:events'
import WebSocket from 'ws'

type Receipt = { ball: PublicBall; at: number; replay: boolean }

export class Fan {
  chat: { message: ChatMessage; at: number }[] = []
  chatSync = 0
  boards: LeaderboardEvent[] = []
  summaries: InningsSummary[] = []
  commentary: CommentaryEvent[] = []
  receipts: Receipt[] = []
  cursors: number[] = []
  ready: { through: number; duration: number } | undefined
  socket: WebSocket | undefined
  errors = 0
  unexpectedCloses = 0
  cursor: number
  private shuttingDown = false

  async expectShutdown() {
    const socket = this.socket
    if (!socket) throw new Error('Missing connection')
    this.shuttingDown = true
    const [code] = await once(socket, 'close', { signal: AbortSignal.timeout(6000) })
    if (code !== 1001) throw new Error('Unexpected server close')
  }

  constructor(since: number) {
    this.cursor = since
  }

  connect(origin: string) {
    this.cursors.push(this.cursor)
    const url = new URL('/ws?matchId=demo&since=' + this.cursor, origin)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    this.ready = undefined
    const started = performance.now()
    const socket = new WebSocket(url, { handshakeTimeout: 5000 })
    this.socket = socket
    socket.on('error', () => this.errors++)
    socket.on('close', (code) => {
      if (this.socket === socket) {
        if (!this.shuttingDown || code !== 1001) this.unexpectedCloses++
        this.shuttingDown = false
        this.socket = undefined
      }
    })
    socket.on('message', (data) => {
      const at = performance.now()
      try {
        const message = JSON.parse(data.toString())
        if (message.type === 'ready') {
          const { through, matchId } = socketReady.parse(message)
          if (this.ready || through !== this.cursor || matchId !== 'demo') this.errors++
          this.ready = { through, duration: at - started }
          return
        }
        if (message.type === 'innings_summary') {
          const item = inningsSummary.parse(message)
          if (!this.ready || item.matchId !== 'demo' || item.finalSeq > this.cursor) this.errors++
          this.summaries.push(item)
          return
        }
        if (message.type === 'commentary') {
          const item = commentaryEvent.parse(message)
          if (!this.ready || item.matchId !== 'demo' || item.seq > this.cursor) this.errors++
          this.commentary.push(item)
          return
        }
        if (message.type === 'chat') {
          const { type, ...item } = chatEvent.parse(message)
          if (type !== 'chat' || !this.ready || item.matchId !== 'demo') this.errors++
          this.chat.push({ message: item, at })
          return
        }
        if (message.type === 'chat_sync') {
          this.chatSync = chatSync.parse(message).through
          return
        }
        if (message.type === 'leaderboard') {
          const event = leaderboardEvent.parse(message)
          if (!this.ready || event.matchId !== 'demo' || event.through > this.cursor) this.errors++
          this.boards.push(event)
          return
        }
        const ball = publicBall.parse(message)
        this.receipts.push({ ball, at, replay: !this.ready })
        if (ball.matchId === 'demo' && ball.seq === this.cursor + 1) this.cursor = ball.seq
      } catch {
        this.errors++
      }
    })
  }

  async disconnect() {
    const socket = this.socket
    if (!socket) return
    this.socket = undefined
    const closed = once(socket, 'close', { signal: AbortSignal.timeout(3000) })
    try {
      socket.close(1000)
      await closed
    } finally {
      socket.terminate()
    }
  }
}
