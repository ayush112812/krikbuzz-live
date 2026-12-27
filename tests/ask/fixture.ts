import { setTimeout as delay } from 'node:timers/promises'
import { askSettings } from '../../server/src/ask.js'
import { ProviderError, type Provider } from '../../server/src/inference.js'

export const select = (name: string, metric: string, player = '', bowler = '') => ({
  status: 'answer',
  operations: [{ name, metric, player, bowler }],
})

export type Mode = 'normal' | 'slow' | 'failed'
const questions = new Map([
  ['Who is the top scorer?', select('get_leaders', 'runs')],
  ['Who is the best batsman?', select('get_leaders', 'runs')],
  ['Who is the top bowler?', select('get_leaders', 'wickets')],
  ['Who is the top wicket taker?', select('get_leaders', 'wickets')],
  ['What is the current score?', select('get_match_state', 'score')],
  ['What happened on the last delivery?', select('get_delivery_events', 'latest')],
])
export function fixtureAsk(mode: Mode = 'normal') {
  const provider: Provider = {
    name: 'fixture',
    model: 'local',
    prepare(prompt) {
      return {
        reserved: 4500,
        async send(signal) {
          await delay(mode === 'slow' ? 3400 : 125, undefined, { signal })
          if (mode === 'failed') throw new ProviderError('server')
          const { question } = JSON.parse(prompt.data)
          const value = questions.get(question) ?? { status: 'clarify', operations: [] }
          return { value, usage: { inputTokens: 740, outputTokens: 110 } }
        },
      }
    },
  }
  return askSettings(provider, {
    AI_ASK_RPM: '10',
    AI_ASK_TPM: '50000',
    AI_TPM: '50000',
    AI_LOCAL_TPM: '50000',
    AI_CONCURRENCY: '20',
    AI_LOCAL_CONCURRENCY: '20',
    AI_TPD: '1000000',
    AI_LOCAL_TPD: '1000000',
  })
}
