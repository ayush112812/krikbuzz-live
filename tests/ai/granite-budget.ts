import { granite } from '../../server/src/cloudflare.js'
import { ProviderError, type Provider } from '../../server/src/inference.js'

// The only holder of the adapter lives in the parent. The PostgreSQL reservation
// precedes this second, non-renewing fence at the actual send boundary.
export const ceiling = { requests: 120, tokens: 32000, neurons: 60, output: 16 }
export const neurons = (input: number, output: number) => (1542 * input + 10158 * output) / 1e6

export function boundedGranite(adapter: Provider) {
  if (adapter.name !== 'cloudflare' || adapter.model !== granite)
    throw new Error('Granite required')
  let attempts = 0,
    input = 0,
    output = 0,
    held = 0,
    heldNeurons = 0,
    unknown = 0
  let stopped: string | undefined
  const close = (reason: string) => {
    stopped ??= reason
  }
  const provider: Provider = {
    name: adapter.name,
    model: adapter.model,
    prepare(prompt) {
      if (
        prompt.feature !== 'commentary' ||
        prompt.field !== 'pick' ||
        prompt.maxTokens !== ceiling.output
      )
        throw new Error('Unexpected request')
      const call = adapter.prepare(prompt)
      const size = call.reserved
      const estimate = neurons(size - ceiling.output, ceiling.output)
      let used = false
      return {
        reserved: size,
        async send(signal) {
          signal.throwIfAborted()
          // No await between checking, marking this call used and debiting the run.
          if (
            used ||
            stopped ||
            attempts >= ceiling.requests ||
            !Number.isSafeInteger(size) ||
            size <= ceiling.output ||
            size > 1200 ||
            input + output + held + size > ceiling.tokens ||
            neurons(input, output) + heldNeurons + estimate > ceiling.neurons
          ) {
            close('limit')
            throw new ProviderError('cancelled')
          }
          used = true
          attempts++
          held += size
          heldNeurons += estimate
          let known = false
          function settle(usage?: { inputTokens: number; outputTokens: number }) {
            if (!usage || !usage.inputTokens || !usage.outputTokens) return
            known = true
            held -= size
            heldNeurons -= estimate
            input += usage.inputTokens
            output += usage.outputTokens
            if (usage.inputTokens > size - ceiling.output || usage.outputTokens > ceiling.output)
              close('usage exceeded reservation')
          }
          try {
            const result = await call.send(signal)
            if (!result.usage?.inputTokens || !result.usage.outputTokens)
              throw new ProviderError('invalid', result.waitMs)
            settle(result.usage)
            if (result.waitMs) close('cooldown')
            return result
          } catch (error) {
            const fault = error instanceof ProviderError ? error : undefined
            settle(fault?.usage)
            if (!known) unknown++
            close(signal.aborted ? 'interrupted or timed out' : (fault?.kind ?? 'network'))
            throw error
          }
        },
      }
    },
  }
  return {
    provider,
    close,
    report: () => ({
      attempts,
      input,
      output,
      unknown,
      reservedUnknownTokens: held,
      estimatedKnownNeurons: neurons(input, output),
      reservedUnknownNeurons: Math.max(0, heldNeurons),
      projectedDaily: attempts && !unknown ? (neurons(input, output) * 34560) / attempts : null,
      projectedDailyWithRetries:
        attempts && !unknown ? (neurons(input, output) * 34560 * 1.1) / attempts : null,
      stopped,
    }),
  }
}
