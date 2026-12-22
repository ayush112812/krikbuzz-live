import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { healthResponse } from '@krikbuzz/shared'
import './styles.css'

const states = {
  checking: { title: 'Checking server…', detail: 'Waiting for a response.', dot: 'bg-amber-500' },
  online: {
    title: 'Server online',
    detail: 'The API responded to the health check.',
    dot: 'bg-emerald-600',
  },
  failed: {
    title: 'Server unavailable',
    detail: 'Check your connection and try again.',
    dot: 'bg-red-600',
  },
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
    <main className="mx-auto max-w-md px-5 pt-[12vh]">
      <header className="mb-7 flex items-center gap-3">
        <svg aria-hidden="true" width="40" height="40" viewBox="0 0 40 40" fill="none">
          <circle cx="20" cy="20" r="19" fill="#075445" />
          <g transform="rotate(35 20 20)" stroke="#d1fa9b">
            <path d="M20 1v38" strokeWidth="2" />
            <path d="M16 2v36M24 2v36" strokeDasharray="2 2" />
          </g>
        </svg>
        <h1 className="text-2xl font-extrabold tracking-tight">Krikbuzz Live</h1>
      </header>
      <section className="rounded-3xl border border-emerald-950/10 bg-white p-6 shadow-sm">
        <h2 className="text-xs font-bold tracking-widest text-emerald-800 uppercase">API status</h2>
        <div role="status" aria-atomic="true" className="mt-5">
          <p className="flex items-center gap-3 text-xl font-bold">
            <span className={'size-3 shrink-0 rounded-full ' + state.dot} />
            {state.title}
          </p>
          <p className="mt-2 text-sm leading-6 text-slate-600">{state.detail}</p>
        </div>
        <button
          type="button"
          disabled={status === 'checking'}
          onClick={() => setStatus('checking')}
          className="mt-6 min-h-12 w-full rounded-xl bg-emerald-900 px-4 font-semibold text-white hover:bg-emerald-800 focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-emerald-700 disabled:opacity-60"
        >
          {status === 'failed' ? 'Retry' : status === 'online' ? 'Check again' : 'Checking…'}
        </button>
      </section>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
