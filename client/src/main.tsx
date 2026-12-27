import { Account, type ActiveSession } from './Account.js'
import { Scoreboard } from './Scoreboard.js'
import { useLiveMatch } from './live.js'
import { StrictMode, useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { healthResponse } from '@krikbuzz/shared'
import './styles.css'

const states = {
  checking: { title: 'Checking API…', dot: 'bg-amber-600' },
  online: { title: 'API responding', dot: 'bg-emerald-700' },
  failed: { title: 'API check failed', dot: 'bg-orange-700' },
}

function Health() {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<keyof typeof states>('checking')
  const state = states[status]

  useEffect(() => {
    if (!open || status !== 'checking') return
    const controller = new AbortController()
    async function check() {
      try {
        const response = await fetch('/api/health', {
          cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
        })
        if (response.status !== 200) throw new Error()
        healthResponse.parse(await response.json())
        if (!controller.signal.aborted) setStatus('online')
      } catch {
        if (!controller.signal.aborted) setStatus('failed')
      }
    }
    void check()
    return () => controller.abort()
  }, [status, open])

  return (
    <details
      className="pb-3 text-sm text-slate-600"
      onToggle={(event) => {
        setOpen(event.currentTarget.open)
        setStatus('checking')
      }}
    >
      <summary className="min-h-11 cursor-pointer py-3 font-semibold">Connection details</summary>
      <p>This checks the HTTP API only. Match status shows whether the live feed has caught up.</p>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <p role="status" aria-atomic="true" className="flex items-center gap-2">
          <span className={'size-2 rounded-full ' + state.dot} />
          {state.title}
        </p>
        <button
          type="button"
          className="min-h-12 font-bold text-emerald-900 hover:underline"
          disabled={status === 'checking'}
          onClick={() => setStatus('checking')}
        >
          {status === 'checking' ? 'Checking…' : 'Check API again'}
        </button>
      </div>
    </details>
  )
}

function App() {
  const live = useLiveMatch()
  const connected = live.phase === 'Live' || live.phase === 'Waiting'
  const dialog = useRef<HTMLDialogElement>(null)
  const [session, setSession] = useState<ActiveSession | null>(null)
  const expire = useCallback(() => setSession(null), [])
  const openAccount = useCallback(() => dialog.current?.showModal(), [])
  return (
    <>
      <header className="mast">
        <div className="page flex items-center justify-between">
          <div className="brand">
            <svg aria-hidden="true" width="31" height="31" viewBox="0 0 40 40" fill="none">
              <circle cx="20" cy="20" r="20" fill="#d6fc76" />
              <g transform="rotate(35 20 20)" stroke="#082934">
                <path d="M20 0v40" strokeWidth="2" />
                <path d="M16 1v38M24 1v38" strokeDasharray="2 2" />
              </g>
            </svg>
            <span>
              Krikbuzz <em>Live</em>
            </span>
          </div>
          <button className="account" aria-haspopup="dialog" onClick={openAccount}>
            <svg
              aria-hidden="true"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="12" cy="7" r="4" />
              <path d="M4 22v-2a8 6 0 0116 0v2" />
            </svg>
            Account
          </button>
        </div>
      </header>
      <Scoreboard
        live={live}
        connected={connected}
        session={session}
        openAccount={openAccount}
        expire={expire}
      />
      <footer className="page">
        <Health />
      </footer>
      <dialog
        ref={dialog}
        className="m-auto w-[min(26rem,94vw)] rounded-2xl text-inherit shadow-xl backdrop:bg-emerald-950/50"
        aria-labelledby="account-title"
      >
        <button
          aria-label="Close account"
          onClick={() => dialog.current?.close()}
          className="ml-auto grid size-11 place-items-center text-2xl text-slate-600"
        >
          ×
        </button>
        <Account connected={connected} session={session} setSession={setSession} />
      </dialog>
    </>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
