import { memo, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  askRedirect,
  askRequest,
  askResponse,
  questionLimit,
  type AskResponse,
} from '@krikbuzz/shared'
import { useDictation } from './Dictation.js'

const suggestions = [
  'Who is the top scorer?',
  'What happened on the last delivery?',
  'What is the current score?',
]
const titles = {
  answered: 'From the match',
  empty: 'No matching play',
  missing: 'Not available yet',
  clarify: 'A little more detail',
  unsupported: 'Outside the match record',
}

function Answer({
  result,
  question,
  previous,
}: {
  result: AskResponse
  question: string
  previous: boolean
}) {
  return (
    <article className="mt-5 rounded-xl bg-emerald-50 p-4 wrap-anywhere">
      <p className="text-xs font-bold tracking-wide text-emerald-800 uppercase">
        {previous && 'Previous question · '}
        {titles[result.status]}
      </p>
      {!askRedirect(question) && <p className="mt-2 text-sm text-slate-700">{question}</p>}
      <p className="mt-1 text-lg font-semibold">{result.answer}</p>
      <p className="mt-2 flex flex-wrap gap-x-2 text-sm text-slate-700">
        <b>
          Game {result.gameId} · Innings {result.innings} · {result.overs} ov
        </b>
        <span>As of #{result.asOfSeq}</span>
      </p>
      {!!result.evidence.length && (
        <details className="mt-2 border-t border-emerald-900/15 text-sm">
          <summary className="cursor-pointer py-3 font-semibold text-emerald-900">
            See evidence
          </summary>
          {result.evidence.map(({ scope, source, from, through, samples }, i) => (
            <div key={i} className="mb-2">
              <p className="font-semibold">
                {source} · {scope}
              </p>
              {from !== null && (
                <p>
                  Checked #{from}
                  {through !== from && ' to #' + through}
                </p>
              )}
              <ul>
                {samples.map((b) => (
                  <li key={b.seq} className="mt-1">
                    #{b.seq} · Innings {b.innings} · {b.overs} ov · {b.detail}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </details>
      )}
    </article>
  )
}

type Draft = { text: string; gameId: number }

export const Ask = memo(function Ask({
  active,
  connected,
  matchId,
  gameId,
}: {
  active: boolean
  connected: boolean
  matchId: string
  gameId: number
}) {
  const [draft, edit] = useState<Draft>({ text: '', gameId })
  const [previousDraft, saveDraft] = useState<Draft>()
  const [result, setResult] = useState<{ question: string; result: AskResponse }>()
  const [failure, setFailure] = useState<{ question: string; message: string }>()
  const [pending, setPending] = useState('')
  const [wait, setWait] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (!wait) return
    const timer = setTimeout(() => setWait(wait - 1), 1000)
    return () => clearTimeout(timer)
  }, [wait])

  const voice = useDictation(active && connected, gameId, (text) => {
    if (draft.text) saveDraft(draft)
    edit({ text, gameId })
    setFailure(undefined)
    input.current?.focus()
  })
  function replace(next: Draft) {
    // Typing or selecting an example takes precedence over any queued speech.
    voice.cancel()
    edit(next)
    setFailure(undefined)
  }
  const question = draft.text.trim()
  const changedGame = !!question && draft.gameId !== gameId
  const error = failure?.question === question ? failure.message : undefined
  const disabled =
    !connected ||
    voice.busy ||
    changedGame ||
    !!wait ||
    !askRequest.safeParse({ question }).success ||
    pending === question
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (disabled) return
    voice.cancel()
    saveDraft(undefined)
    request.current?.abort()
    const current = new AbortController()
    request.current = current
    setPending(question)
    setFailure(undefined)
    const setError = (message: string) => setFailure({ question, message })
    setResult(undefined)
    try {
      const res = await fetch('/api/matches/' + encodeURIComponent(matchId) + '/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
        signal: AbortSignal.any([current.signal, AbortSignal.timeout(15000)]),
      })
      if (current.signal.aborted) return
      if (res.status === 429) {
        setWait(Math.max(1, Math.min(60, Number(res.headers.get('Retry-After')) || 60)))
        setError('Question limit reached. Please wait before trying again.')
        return
      }
      if (!res.ok) {
        const problem = res.status === 503 ? await res.json().catch(() => null) : null
        if (current.signal.aborted) return
        if (problem?.code === 'ASK_DISABLED') {
          setError('Ask is disabled on this server. Live scores are still available.')
          return
        }
        if (problem?.code === 'ASK_CAPACITY') {
          setError('Ask has reached its shared limit. Try again later.')
          return
        }
        if (res.headers.get('X-Ask-Error') === 'invalid-plan') {
          setError('The answer plan could not be verified. Try rephrasing your question.')
          return
        }
        setError(
          res.status === 400
            ? 'Check your question and try again.'
            : 'Ask is temporarily unavailable. You can retry here.',
        )
        return
      }
      const result = askResponse.parse(await res.json())
      if (result.matchId !== matchId) throw new Error()
      if (!current.signal.aborted) setResult({ question, result })
    } catch {
      if (!current.signal.aborted) setError('Couldn’t verify an answer. Please try again.')
    } finally {
      if (request.current === current) setPending('')
    }
  }

  return (
    <section
      hidden={!active}
      className="predict-panel ask-panel self-start p-4 sm:p-6"
      aria-labelledby="ask-title"
    >
      <h2 id="ask-title" className="text-xl font-bold">
        Ask the Match
      </h2>
      <p className="mt-1 text-sm text-slate-600">
        Ask about recorded play in this game. Leave out personal details.
      </p>
      <form className="mt-4" onSubmit={submit} aria-busy={!!pending}>
        <label className="text-sm font-bold" htmlFor="question">
          Your question
        </label>
        <input
          ref={input}
          id="question"
          type="text"
          autoComplete="off"
          enterKeyHint="send"
          placeholder="Who hit the last six?"
          maxLength={questionLimit}
          value={draft.text}
          onChange={(e) => replace({ text: e.target.value, gameId })}
        />
        {voice.controls}
        {previousDraft && (
          <button
            type="button"
            className="min-h-11 text-sm font-semibold text-emerald-900 underline"
            onClick={() => {
              replace(previousDraft)
              saveDraft(undefined)
              input.current?.focus()
            }}
          >
            Restore previous draft
          </button>
        )}
        {changedGame && (
          <div className="mt-2 text-sm">
            <p role="status">
              Game {draft.gameId} ended. Review this question for game {gameId}.
            </p>
            <button
              type="button"
              className="min-h-11 font-semibold text-emerald-900 underline"
              onClick={() => replace({ text: draft.text, gameId })}
            >
              Use for game {gameId}
            </button>
          </div>
        )}
        <button type="submit" className="primary mt-3" disabled={disabled}>
          {wait
            ? 'Retry in ' + wait + 's'
            : pending === question && pending
              ? 'Checking…'
              : error
                ? 'Retry question'
                : 'Ask question'}
        </button>
      </form>
      {!connected && (
        <p className="mt-3 text-sm">Reconnect to ask. Your draft is saved on this page.</p>
      )}
      <div role="status" aria-atomic="true">
        {pending && (
          <p className="mt-4 text-sm wrap-anywhere">
            {pending === question ? 'Checking the match record…' : 'Checking previous question…'}
          </p>
        )}
        {error && <p className="pick-status">{error}</p>}
        {result && (
          <Answer
            {...result}
            previous={result.question !== question || result.result.gameId !== gameId}
          />
        )}
      </div>
      <h3 className="mt-5 text-sm font-semibold text-slate-600">Try a question</h3>
      <div className="suggestions">
        {suggestions.map((q) => (
          <button
            key={q}
            className="min-h-11 rounded-xl border border-emerald-900/20 px-3 py-2 text-left text-sm font-semibold text-emerald-900 hover:bg-emerald-50"
            onClick={() => {
              replace({ text: q, gameId })
              input.current?.focus()
            }}
          >
            {q} <span aria-hidden="true">↗</span>
          </button>
        ))}
      </div>
    </section>
  )
})
