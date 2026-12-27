import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { decodeJwt } from 'jose'
import { authResponse, loginRequest, signupRequest, type Session } from '@krikbuzz/shared'

const errors: Record<number, string> = {
  400: 'Check the details you entered.',
  401: 'Incorrect email or password.',
  409: 'This email is already registered. Log in instead.',
  429: 'Too many attempts. Try again in a minute.',
}

export type ActiveSession = Session & { expires: number }
export function Account({
  connected,
  session,
  setSession,
}: {
  connected: boolean
  session: ActiveSession | null
  setSession: (next: ActiveSession | null) => void
}) {
  const [mode, setMode] = useState<'login' | 'signup' | 'guest'>('login')
  const [notice, setNotice] = useState('')
  const [visible, setVisible] = useState(false)
  const [pending, setPending] = useState(false)
  const submitting = useRef<AbortController | null>(null)
  const passwordInput = useRef<HTMLInputElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const signup = mode === 'signup'
  const view = session ? 'account' : mode
  const previousView = useRef(view)

  useEffect(() => {
    const dialog = title.current?.closest('dialog')
    function dismiss() {
      submitting.current?.abort()
      submitting.current = null
      if (passwordInput.current) passwordInput.current.value = ''
      setVisible(false)
      setPending(false)
      setNotice('')
    }
    dialog?.addEventListener('close', dismiss)
    return () => {
      dialog?.removeEventListener('close', dismiss)
      submitting.current?.abort()
    }
  }, [])

  useLayoutEffect(() => {
    // Focus before the next keystroke can move into the new form. Leave initial focus alone.
    if (view !== previousView.current) title.current?.focus()
    previousView.current = view
  }, [view])

  function change(next: typeof mode, message = '') {
    setMode(next)
    setVisible(false)
    setSession(null)
    setNotice(message)
  }

  useEffect(() => {
    if (!session) return
    // Only schedule the UI timeout here. The server verifies access independently.
    const { expires } = session
    const expire = () => change('login', 'Your session expired. Log in again.')
    const onVisible = () => {
      if (Date.now() >= expires) expire()
    }
    const timeout = setTimeout(expire, Math.max(0, expires - Date.now()))
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearTimeout(timeout)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [session])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!connected || submitting.current) return
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    const result = (signup ? signupRequest : loginRequest).safeParse(fields)
    if (!result.success) {
      const field = String(result.error.issues[0]?.path[0])
      setNotice(
        field === 'email'
          ? 'Enter a valid email address.'
          : field === 'name'
            ? 'Enter a display name of up to 80 characters.'
            : signup
              ? 'Use 8 to 256 characters for your password.'
              : 'Enter your password.',
      )
      event.currentTarget.querySelector<HTMLInputElement>('input[name="' + field + '"]')?.focus()
      return
    }
    const attempt = new AbortController()
    submitting.current = attempt
    const dialog = event.currentTarget.closest('dialog')
    const current = () => submitting.current === attempt && dialog?.open
    setPending(true)
    setNotice('')
    try {
      const response = await fetch('/api/auth/' + mode, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(result.data),
        signal: AbortSignal.any([attempt.signal, AbortSignal.timeout(12000)]),
        redirect: 'error',
      })
      if (!current()) return
      if (!response.ok) {
        setNotice(errors[response.status] ?? 'Account service unavailable. Try again shortly.')
        return
      }
      const data = authResponse.parse(await response.json())
      if (!current()) return
      const { exp } = decodeJwt(data.token)
      if (!exp || exp * 1000 <= Date.now()) {
        setNotice('Your session expired. Log in again.')
        return
      }
      setSession({ ...data, expires: exp * 1000 })
      setMode('login')
      setVisible(false)
    } catch {
      if (current()) setNotice('Could not connect to the account service. Try again.')
    } finally {
      if (submitting.current === attempt) {
        submitting.current = null
        setPending(false)
      }
    }
  }
  return (
    <section className="px-5 pb-6 sm:px-9 sm:pb-8" aria-labelledby="account-title">
      <h2
        className="text-[1.65rem] leading-tight font-bold tracking-tight [overflow-wrap:anywhere]"
        ref={title}
        tabIndex={-1}
        id="account-title"
      >
        {session
          ? 'Welcome, ' + session.user.name
          : mode === 'guest'
            ? 'Guest access'
            : signup
              ? 'Create your account'
              : 'Log in'}
      </h2>
      {session ? (
        <>
          <p className="mt-2 text-sm text-slate-600 break-all">{session.user.email}</p>
          <p className="mt-5 text-sm font-semibold">
            {session.user.role === 'admin' ? 'Administrator' : 'Fan'} account
          </p>
          <button className="primary mt-6" onClick={() => change('login', 'You’re logged out.')}>
            Log out
          </button>
        </>
      ) : mode === 'guest' ? (
        <>
          <p className="my-5 text-slate-600">
            You’re browsing as a guest. You can follow every delivery without signing in.
          </p>
          <button className="primary" onClick={() => change('login')}>
            Log in
          </button>
        </>
      ) : (
        <>
          <form key={mode} noValidate onSubmit={submit} aria-busy={pending} className="mt-5">
            {!connected && (
              <p role="status">Sign in or create an account when the match reconnects.</p>
            )}
            <fieldset disabled={pending} className="space-y-4">
              {signup && (
                <label>
                  Display name
                  <input
                    required
                    name="name"
                    autoComplete="nickname"
                    maxLength={80}
                    placeholder="Your name"
                  />
                </label>
              )}
              <label>
                Email address
                <input
                  required
                  type="email"
                  autoComplete="email"
                  name="email"
                  maxLength={254}
                  autoCapitalize="none"
                  placeholder="you@example.com"
                />
              </label>
              <div>
                <label htmlFor="password">Password</label>
                <div className="relative">
                  <input
                    ref={passwordInput}
                    id="password"
                    name="password"
                    required
                    type={visible ? 'text' : 'password'}
                    autoComplete={signup ? 'new-password' : 'current-password'}
                    maxLength={256}
                    placeholder={signup ? 'At least 8 characters' : 'Enter your password'}
                    className="pr-17"
                  />
                  <button
                    type="button"
                    className="absolute inset-y-0 right-0 px-3 text-sm font-semibold text-emerald-800"
                    aria-label={visible ? 'Hide password' : 'Show password'}
                    onClick={() => setVisible(!visible)}
                  >
                    {visible ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>
              {notice && (
                <p role="alert" className="text-sm font-medium text-red-800">
                  {notice}
                </p>
              )}
              <button
                type="submit"
                className="primary mt-2"
                aria-live="polite"
                disabled={!connected}
              >
                {pending ? 'Please wait…' : signup ? 'Create account' : 'Log in'}
              </button>
            </fieldset>
          </form>
          <p className="mt-4 text-center text-sm text-slate-600">
            {signup ? 'Already have an account?' : 'New to Krikbuzz?'}{' '}
            <button
              type="button"
              className="min-h-11 font-bold text-emerald-800 hover:underline"
              disabled={pending}
              onClick={() => change(signup ? 'login' : 'signup')}
            >
              {signup ? 'Log in' : 'Sign up'}
            </button>
          </p>
          <div className="mt-2 border-t border-slate-200 pt-3">
            <button
              type="button"
              className="min-h-11 w-full text-sm font-semibold text-slate-600 hover:text-emerald-900"
              disabled={pending}
              onClick={() => change('guest')}
            >
              Continue as guest <span aria-hidden="true">→</span>
            </button>
          </div>
        </>
      )}
    </section>
  )
}
