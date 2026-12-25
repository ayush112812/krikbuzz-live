import { setTimeout as delay } from 'node:timers/promises'
import { ProviderError, type Prompt, type Provider } from '../../server/src/inference.js'
import { workerSettings } from '../../server/src/commentary.js'

export function sample(prompt: Prompt) {
  const { openings, endings } = JSON.parse(prompt.data)
  return { commentary: openings[0] + (endings.at(-1) ? ' — ' + endings.at(-1) : '') + '.' }
}

export function fake(ms = 0, failure = false): Provider {
  return {
    name: 'fixture',
    model: 'local',
    prepare(prompt) {
      return {
        reserved: 1000,
        async send(signal) {
          if (ms) await delay(ms, undefined, { signal })
          if (failure) throw new ProviderError('server')
          return { value: sample(prompt), usage: { inputTokens: 101, outputTokens: 19 } }
        },
      }
    },
  }
}

export function simulated(provider = fake()) {
  const env: NodeJS.ProcessEnv = {}
  for (const prefix of ['AI', 'AI_LOCAL'])
    for (const unit of ['RPM', 'RPD', 'TPM', 'TPD']) env[prefix + '_' + unit] = '1000000'
  return workerSettings(provider, env)
}
