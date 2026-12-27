import type { Page } from '@playwright/test'

type Mode = 'standard' | 'prefixed' | 'absent' | 'constructor' | 'start' | 'insecure' | 'restricted'
type SpeechEvent = 'final' | 'interim' | 'error' | 'end' | 'nomatch'
declare global {
  interface Window {
    speechTest: {
      counts: { starts: number; stops: number; aborts: number; detached: number }
      emit: (event: SpeechEvent, value: string, index?: number) => void
    }
  }
}

export async function mockSpeech(page: Page, mode: Mode = 'standard') {
  await page.addInitScript((mode) => {
    // Fail closed even if the test runner cannot initialize the double.
    for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) {
      Object.defineProperty(window, name, { value: undefined, configurable: true })
    }
    const counts = { starts: 0, stops: 0, aborts: 0, detached: 0 }
    // Retain copies of callbacks to simulate notifications already queued
    // when the app detached a listener or started another session.
    const sessions: ((event: SpeechEvent, value: string) => void)[] = []
    window.speechTest = {
      counts,
      emit: (event, value, index = sessions.length - 1) => sessions[index]!(event, value),
    }
    class Fake {
      continuous = true
      interimResults = true
      onstart?: () => void
      onerror?: (e: { error: string }) => void
      onend?: () => void
      onnomatch?: () => void
      onresult?: (event: unknown) => void
      constructor() {
        if (mode === 'constructor') throw Error('unavailable')
      }
      start() {
        counts.starts++
        if (mode === 'start' || this.continuous || this.interimResults) throw Error('cannot start')
        const { onerror, onend, onnomatch, onresult } = this
        sessions.push((event, value) => {
          if (event === 'error') onerror?.({ error: value })
          else if (event === 'end') onend?.()
          else if (event === 'nomatch') onnomatch?.()
          else
            onresult?.({
              resultIndex: 0,
              results: [{ isFinal: event === 'final', 0: { transcript: value } }],
            })
        })
        this.onstart?.()
      }
      stop() {
        counts.stops++
      }
      abort() {
        counts.aborts++
        if (!this.onresult && !this.onerror && !this.onend && !this.onstart && !this.onnomatch)
          counts.detached++
        this.onerror?.({ error: 'aborted' })
      }
    }
    Object.defineProperty(window, 'SpeechRecognition', {
      value: mode === 'prefixed' || mode === 'absent' ? undefined : Fake,
    })
    Object.defineProperty(window, 'webkitSpeechRecognition', {
      value: mode === 'prefixed' ? Fake : undefined,
    })
    if (mode === 'insecure') Object.defineProperty(window, 'isSecureContext', { value: false })
    if (mode === 'restricted')
      Object.defineProperty(document, 'featurePolicy', { value: { allowsFeature: () => false } })
  }, mode)
}
export async function verifySpeechMock(page: Page) {
  const installed = await page.evaluate(() => {
    const browser = window as Window & {
      SpeechRecognition?: unknown
      webkitSpeechRecognition?: unknown
    }
    return (
      !!window.speechTest &&
      [browser.SpeechRecognition, browser.webkitSpeechRecognition].some(
        (api) => typeof api === 'function' && api.name === 'Fake',
      )
    )
  })
  if (!installed) throw new Error('Missing simulated speech API')
}
export function speech(page: Page, event: SpeechEvent, value = '', index?: number) {
  return page.evaluate(({ event, value, index }) => window.speechTest.emit(event, value, index), {
    event,
    value,
    index,
  })
}
