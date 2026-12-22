import { Account } from './Account.js'
import { Ground } from './Ground.js'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { healthResponse } from '@krikbuzz/shared'
import './styles.css'

const states = {
  checking: { title: 'Checking server…', dot: 'bg-amber-500' },
  online: { title: 'Server online', dot: 'bg-lime-300' },
  failed: { title: 'Server unavailable', dot: 'bg-orange-300' },
}

function App() {
  const [status, setStatus] = useState<keyof typeof states>('checking')
  const state = states[status]

  useEffect(() => {
    if (status !== 'checking') return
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
  }, [status])

  return (
    <main className="w-full max-w-[440px] overflow-hidden rounded-3xl bg-white shadow-[0_12px_50px_#143b3015] ring-1 ring-black/5">
      <header className="relative isolate overflow-hidden bg-linear-to-r from-[#07392f] to-[#126052] px-6 py-6 text-white sm:px-9 sm:py-8">
        <Ground />
        <div className="relative flex items-center gap-2">
          <svg aria-hidden="true" width="31" height="31" viewBox="0 0 40 40" fill="none">
            <circle cx="20" cy="20" r="19" fill="#d7fa98" />
            <g transform="rotate(35 20 20)" stroke="#075445">
              <path d="M20 1v38" strokeWidth="2" />
              <path d="M16 2v36M24 2v36" strokeDasharray="2 2" />
            </g>
          </svg>
          <h1 className="text-xl font-extrabold tracking-tight">Krikbuzz Live</h1>
        </div>
        <div className="relative mt-3 flex w-fit items-center gap-1 rounded-full bg-[#05362d] pl-3 pr-1 text-xs font-semibold">
          <p role="status" aria-atomic="true" className="flex items-center gap-2">
            <span className={'size-2 rounded-full ' + state.dot} />
            {state.title}
          </p>
          <button
            type="button"
            className="grid size-11 place-items-center rounded-full hover:bg-white/10"
            disabled={status === 'checking'}
            onClick={() => setStatus('checking')}
            aria-label={
              status === 'failed' ? 'Retry' : status === 'online' ? 'Check again' : 'Checking…'
            }
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="size-4"
            >
              <path d="M20 11a8 8 0 1 0-2 7 M20 4v7h-7" />
            </svg>
          </button>
        </div>
      </header>
      <Account />
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
