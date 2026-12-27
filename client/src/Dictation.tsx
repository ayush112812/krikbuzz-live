import { useLayoutEffect, useRef, useState } from 'react'
import { askRequest, questionLimit } from '@krikbuzz/shared'

// Only the single-utterance subset used here. Some browsers still expose
// the prefixed constructor, and availability does not guarantee permission.
type Recognition = {
  continuous: boolean
  interimResults: boolean
  start(): void
  stop(): void
  abort(): void
  onstart: (() => void) | null
  onresult:
    | ((event: {
        resultIndex: number
        results: ArrayLike<{ isFinal: boolean; 0?: { transcript: string } }>
      }) => void)
    | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  onnomatch: (() => void) | null
}
type Constructor = new () => Recognition

function available() {
  if (!window.isSecureContext || window.top !== window || !navigator.onLine) return
  const policy = (
    document as Document & { featurePolicy?: { allowsFeature: (name: string) => boolean } }
  ).featurePolicy
  if (policy && !policy.allowsFeature('microphone')) return
  const browser = window as Window & {
    SpeechRecognition?: Constructor
    webkitSpeechRecognition?: Constructor
  }
  const api = browser.SpeechRecognition ?? browser.webkitSpeechRecognition
  return typeof api === 'function' ? api : undefined
}

const silence = 'No speech detected. Try again or type your question.'
const unavailable = 'Voice input is unavailable. Type your question instead.'
const timeout = 'Listening timed out. Try again or type your question.'
function failure(code: string) {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Voice access was denied. Check browser permissions or type your question.'
    case 'audio-capture':
      return 'Microphone unavailable. Check your device or type your question.'
    case 'language-not-supported':
      return 'Speech recognition does not support this language. Type your question instead.'
    case 'no-speech':
      return silence
    case 'network':
      return 'Couldn’t reach the speech service. Type your question instead.'
    default:
      return unavailable
  }
}

type Session = { recognition: Recognition; timer: number; stopping: boolean }
const control =
  'min-h-11 rounded-xl border border-emerald-900/25 px-3 text-sm font-semibold text-emerald-900 hover:bg-emerald-50'

export function useDictation(enabled: boolean, gameId: number, accept: (text: string) => void) {
  const current = useRef<Session | null>(null)
  const [phase, setPhase] = useState<'idle' | 'listening' | 'finishing'>('idle')
  const [message, report] = useState('')
  const api = enabled && available()
  function cancel(reason = '') {
    dispose()
    setPhase('idle')
    report(reason)
  }
  // Detach before aborting. A browser can synchronously fire an error or
  // deliver a previously queued callback after a new session has started.
  function dispose() {
    const session = current.current
    if (!session) return
    current.current = null
    window.clearTimeout(session.timer)
    const r = session.recognition
    r.onresult = r.onerror = r.onnomatch = r.onend = r.onstart = null
    try {
      r.abort()
    } catch {
      /* The service may already have closed. */
    }
  }
  useLayoutEffect(() => {
    setPhase('idle')
    report('')
    if (!enabled) return
    const leave = () => cancel()
    const hide = () => {
      if (document.hidden) leave()
    }
    const account = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.closest('dialog')) leave()
    }
    window.addEventListener('offline', leave)
    window.addEventListener('pagehide', leave)
    document.addEventListener('visibilitychange', hide)
    document.addEventListener('focusin', account)
    return () => {
      window.removeEventListener('offline', leave)
      window.removeEventListener('pagehide', leave)
      document.removeEventListener('visibilitychange', hide)
      document.removeEventListener('focusin', account)
      dispose()
    }
  }, [enabled, gameId])
  function start() {
    if (current.current || !api || document.hidden || !available()) return
    try {
      const r = new api()
      const session = {
        recognition: r,
        stopping: false,
        timer: window.setTimeout(() => {
          if (current.current === session) cancel(timeout)
        }, 15000),
      }
      current.current = session
      r.continuous = false
      r.interimResults = false
      r.onstart = () => {
        if (current.current === session && !session.stopping) report('Listening for one question…')
      }
      r.onerror = ({ error }) => {
        if (current.current === session) cancel(failure(error))
      }
      r.onend = r.onnomatch = () => {
        if (current.current === session) cancel(silence)
      }
      r.onresult = ({ resultIndex, results }) => {
        if (current.current !== session) return
        const result = results[resultIndex]
        if (!result?.isFinal) return
        const text = result[0]?.transcript.trim() ?? ''
        if (!text) return cancel(silence)
        if (text.length > questionLimit)
          return cancel('Question too long. Try a shorter question or type it.')
        if (!askRequest.safeParse({ question: text }).success)
          return cancel('Couldn’t understand the question. Try again or type it.')
        cancel('Review the words, then select Ask question.')
        accept(text)
      }
      setPhase('listening')
      report('Starting microphone…')
      r.start()
    } catch {
      cancel(unavailable)
    }
  }
  function stop() {
    const session = current.current
    if (!session || session.stopping) return
    session.stopping = true
    setPhase('finishing')
    report('Finishing your question…')
    window.clearTimeout(session.timer)
    session.timer = window.setTimeout(() => {
      if (current.current === session) cancel(timeout)
    }, 4000)
    try {
      session.recognition.stop()
    } catch {
      cancel(unavailable)
    }
  }
  const busy = phase !== 'idle'
  const controls = api && (
    <div className="mt-3 text-sm">
      <p id="voice-notice" className="text-slate-600">
        Your browser may send audio to its speech service. You can edit the words before asking.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          className={control + ' flex items-center gap-2'}
          aria-describedby="voice-notice"
          disabled={phase === 'finishing'}
          onClick={busy ? stop : start}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            {busy ? (
              <rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" />
            ) : (
              <path d="M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 10v1a7 7 0 0 0 14 0v-1M12 18v4M8 22h8" />
            )}
          </svg>
          {busy ? 'Stop' : 'Use microphone'}
        </button>
        {busy && (
          <button
            className={control}
            type="button"
            onClick={() => cancel('Voice input cancelled.')}
          >
            Cancel
          </button>
        )}
      </div>
      <p role="status" className="font-semibold text-emerald-900">
        {message}
      </p>
    </div>
  )
  return { controls, busy, cancel }
}
