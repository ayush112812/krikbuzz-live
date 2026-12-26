import { setTimeout as delay } from 'node:timers/promises'
import { ProviderError, type Prompt } from '../../server/src/inference.js'
import { summarySettings } from '../../server/src/summary-worker.js'
import { summaryPrompt } from '../../server/src/summary-prompt.js'
import { fixtureGame, opening, dot } from '../ask/game.js'

export function syntheticInnings() {
  const { snapshot, rows } = fixtureGame([...opening, ...Array(113).fill(dot)])
  return summaryPrompt(snapshot.game.firstInnings!, rows)
}
export function composition(prompt: Prompt) {
  if (prompt.feature !== 'summary') throw new Error('Expected summary')
  const choices = prompt.schema.properties as Record<
    'phase' | 'style' | 'highlights',
    { enum: string[] }
  >
  return {
    phase: choices.phase.enum[0]!,
    style: choices.style.enum[0]!,
    highlights: choices.highlights.enum[0]!,
  }
}
export function syntheticWorker(ms = 0, fault?: 'invalid' | 'credentials' | 'server') {
  return summarySettings(
    {
      name: 'fixture',
      model: 'local',
      prepare(prompt) {
        return {
          reserved: 3000,
          async send(signal) {
            if (ms) await delay(ms, undefined, { signal })
            if (fault) throw new ProviderError(fault)
            return { value: composition(prompt), usage: { inputTokens: 300, outputTokens: 150 } }
          },
        }
      },
    },
    {
      AI_SUMMARY_RPM: '10',
      AI_SUMMARY_TPM: '50000',
      AI_SUMMARY_RPD: '20',
      AI_SUMMARY_TPD: '50000',
      AI_TPM: '50000',
      AI_LOCAL_TPM: '50000',
      AI_CONCURRENCY: '20',
      AI_LOCAL_CONCURRENCY: '20',
    },
  )
}
