import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  chatHistory,
  chatLimit,
  chatLength,
  chatMessage,
  chatRequest,
  type ChatMessage,
  type Session,
} from '@krikbuzz/shared'
import type { AccountActions } from './Predict.js'

const path = '/api/matches/demo/chat'
type Props = AccountActions & {
  events: ChatMessage[]
  through: number
  gameId: number
  connection: number
  connected: boolean
  active: boolean
}
const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })

function merge(...pages: ChatMessage[][]) {
  const byId = new Map<number, ChatMessage>()
  for (const page of pages) for (const item of page) byId.set(item.id, item)
  return [...byId.values()].sort((a, b) => a.position - b.position).slice(-80)
}

// A live event or POST can overtake a history read in either direction.
// Keep a contiguous cursor and never replace newer rows with a stale page.
function useConversation({ events, through, active, connection }: Props) {
  const [rows, setRows] = useState<ChatMessage[]>([])
  const [failed, setFailed] = useState(false)
  const [ready, setReady] = useState(false)
  const [readOnly, setReadOnly] = useState<boolean | null>(null)
  const [retry, setRetry] = useState(0)
  const cursor = useRef<number | undefined>(undefined)
  const [gap, setGap] = useState<number | null>(null)
  const syncing = useRef(false)
  const lastRead = useRef<string | null>(null)
  const messages = useMemo(() => merge(rows, events), [rows, events])
  useEffect(() => {
    if (!active) return
    let position = cursor.current
    if (position === undefined) return
    for (const message of messages) {
      if (message.position === position + 1) position++
    }
    cursor.current = position
    if (!syncing.current && position < Math.max(through, messages.at(-1)?.position ?? 0))
      setGap(position)
  }, [messages, through, active, ready])

  useEffect(() => {
    if (!active) return
    const key = [connection, retry, gap].join('/')
    if (lastRead.current === key) return
    syncing.current = true
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    async function read() {
      let position = cursor.current
      let page: ChatMessage[] = []
      // For a long absence jump to the recent window after two catch-up pages.
      for (let i = 0; i < 3; i++) {
        const query = position === undefined || i === 2 ? '' : '?since=' + position
        const result = await fetch(path + query, { signal, cache: 'no-store' })
        if (!result.ok) throw new Error('Chat unavailable')
        const body = chatHistory.parse(await result.json())
        signal.throwIfAborted()
        setReadOnly(result.headers.get('X-Chat-Mode') === 'read-only')
        if (body.messages.some((m) => m.matchId !== 'demo')) throw new Error('Unexpected match')
        page = query ? merge(page, body.messages) : body.messages
        position = page.at(-1)?.position ?? position ?? 0
        if (!body.hasMore) break
      }
      signal.throwIfAborted()
      if (gap !== null && position === gap)
        throw new Error('History has not reached the announced position')
      syncing.current = false
      cursor.current = Math.max(cursor.current ?? 0, position ?? 0)
      setRows((known) => merge(known, page))
      lastRead.current = key
      setReady(true)
      setFailed(false)
    }
    queueMicrotask(() => {
      if (!controller.signal.aborted)
        void read().catch(() => {
          if (!controller.signal.aborted) {
            syncing.current = false
            setFailed(true)
          }
        })
    })
    return () => {
      syncing.current = false
      controller.abort()
    }
  }, [active, connection, retry, gap])
  return {
    messages,
    readOnly,
    failed,
    ready,
    reload() {
      setFailed(false)
      setRetry((n) => n + 1)
    },
    accept(m: ChatMessage) {
      setRows((known) => merge(known, [m]))
    },
  }
}

function Composer({
  session,
  connected,
  accept,
  expire,
}: {
  session: Session
  connected: boolean
  accept: (item: ChatMessage) => void
  expire: () => void
}) {
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [wait, setWait] = useState(0)
  const request = useRef<AbortController | null>(null)
  const deadline = useRef(0)
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (!wait) return
    const timer = window.setInterval(
      () => setWait(Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000))),
      200,
    )
    return () => window.clearInterval(timer)
  }, [wait])
  const length = chatLength(draft)
  const input = chatRequest.safeParse({ text: draft })
  const disabled = pending || !!wait || !connected || !input.success || length > chatLimit
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (disabled || request.current || !input.success) return
    const controller = new AbortController()
    request.current = controller
    setPending(true)
    setError('')
    try {
      const response = await fetch(path, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + session.token, 'content-type': 'application/json' },
        body: JSON.stringify(input.data),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
      })
      if (controller.signal.aborted) return
      if (response.status === 401) return expire()
      if (response.status === 429) {
        const seconds = Math.max(1, Math.min(10, Number(response.headers.get('Retry-After')) || 10))
        deadline.current = Date.now() + 1000 * seconds
        setWait(seconds)
        return
      }
      if (response.status === 422) return setError('Message blocked. Please keep it respectful.')
      if (response.status === 400) return setError('Check the text and try again.')
      if (response.status === 503) return setError('Chat is unavailable. Try again shortly.')
      if (response.status !== 201) throw new Error('Send failed')
      const message = chatMessage.parse(await response.json())
      if (message.matchId !== 'demo' || message.userId !== session.user.id)
        throw new Error('Unexpected message')
      accept(message)
      setDraft('')
    } catch {
      setError('Send unconfirmed. Check chat before trying again.')
    } finally {
      request.current = null
      setPending(false)
    }
  }
  return (
    <form className="composer" onSubmit={submit}>
      <div className="flex items-center gap-2">
        <input
          dir="auto"
          aria-label="Chat message"
          aria-describedby="chat-count"
          autoComplete="off"
          enterKeyHint="send"
          placeholder="Write a message…"
          value={draft}
          readOnly={pending}
          maxLength={2048}
          onChange={(event) => {
            setDraft(event.target.value)
            setError('')
          }}
        />
        <button type="submit" disabled={disabled} aria-label={pending ? 'Sending' : 'Send message'}>
          {pending ? (
            'Sending…'
          ) : (
            <>
              Send{' '}
              <svg
                aria-hidden="true"
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinejoin="round"
              >
                <path d="M3 3l19 9-19 9 3-9zM6 12h16" />
              </svg>
            </>
          )}
        </button>
      </div>
      <div className="mt-2 flex justify-between gap-2 text-xs text-slate-600">
        <span role="status" className={error ? 'font-semibold text-red-800' : ''}>
          {wait
            ? 'Limit reached. Try again in ' + wait + 's.'
            : error || (pending ? 'Checking message…' : 'Moderated · 5 attempts per 10s')}
        </span>
        <span id="chat-count" className={length > chatLimit ? 'font-bold text-red-800' : ''}>
          {length}/{chatLimit}
        </span>
      </div>
    </form>
  )
}

export const Chat = memo(function Chat(props: Props) {
  const { active, session, connected, gameId, openAccount } = props
  const { messages, ready, failed, reload, accept, readOnly } = useConversation(props)
  const list = useRef<HTMLOListElement>(null)
  const [paused, setPaused] = useState<ChatMessage[] | null>(null)
  const [expired, setExpired] = useState(false)
  const visible = paused ?? messages
  useLayoutEffect(() => {
    const el = list.current
    if (!el || !active || paused) return
    const latest = () => {
      el.scrollTop = el.scrollHeight
    }
    latest()
    const observer = new ResizeObserver(latest)
    observer.observe(el)
    return () => observer.disconnect()
  }, [active, messages, paused])
  function scroll() {
    const el = list.current!
    if (!active) return
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 24) setPaused(null)
    else setPaused((known) => known ?? messages)
  }
  return (
    <section aria-label="Fan chat" className="chat-panel" hidden={!active}>
      <div className="chat-header">
        <h2 className="text-lg font-bold tracking-tight">Fan chat</h2>
        {!connected && (
          <span className="text-sm font-medium text-amber-900">Waiting for connection</span>
        )}
      </div>
      {failed && (
        <div className="chat-retry" role="status">
          Couldn’t load chat.<button onClick={reload}>Retry</button>
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        <ol
          className="messages"
          ref={list}
          tabIndex={0}
          aria-label="Recent messages"
          onScroll={scroll}
        >
          {!visible.length && !failed && (
            <li className="chat-empty">
              {ready
                ? readOnly
                  ? 'No messages yet.'
                  : 'No messages yet. Start the conversation.'
                : 'Loading chat…'}
            </li>
          )}
          {visible.map((item) => {
            const mine = item.userId === session?.user.id
            return (
              <li className={mine ? 'message mine' : 'message'} key={item.id}>
                <div className="byline">
                  <bdi>{item.displayName}</bdi>
                  {mine && <strong>You</strong>}
                  {item.gameId !== gameId && <span>Earlier in this room · Game {item.gameId}</span>}
                  <time dateTime={item.createdAt}>{time.format(new Date(item.createdAt))}</time>
                </div>
                <p dir="auto">{item.text}</p>
              </li>
            )
          })}
        </ol>
        {paused && (
          <button
            className="newest"
            onClick={() => {
              setPaused(null)
              list.current?.focus()
            }}
          >
            {paused.at(-1)?.id === messages.at(-1)?.id ? 'Newest' : 'New messages'} ↓
          </button>
        )}
      </div>
      {readOnly === null && (!failed || session) ? null : readOnly ? (
        <p className="composer text-sm" role="status">
          Chat is read-only while moderation is off.
        </p>
      ) : session ? (
        <Composer
          key={session.user.id}
          session={session}
          connected={connected}
          accept={accept}
          expire={() => {
            setExpired(true)
            props.expire()
          }}
        />
      ) : (
        <div className="composer guest">
          <p>
            {expired
              ? 'Session expired. Log in again.'
              : failed
                ? 'Chat unavailable'
                : 'Join the conversation'}
          </p>
          <button
            onClick={() => {
              setExpired(false)
              openAccount()
            }}
          >
            Log in to chat
          </button>
        </div>
      )}
    </section>
  )
})
