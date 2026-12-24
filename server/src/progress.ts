import { writeFile } from 'node:fs/promises'

// Docker probes read a container-local heartbeat. They never borrow a session
// from the writer, publisher or dedicated live delivery pool.
let last = -Infinity
export function markProgress() {
  if (process.env.NODE_ENV !== 'production' || performance.now() - last < 1000) return
  last = performance.now()
  void writeFile('/tmp/progress', String(Date.now())).catch(() =>
    console.warn('Worker health check unavailable'),
  )
}
