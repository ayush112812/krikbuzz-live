import { createStore } from 'zustand'
import { commentaryEvent, commentaryHistory, type CommentaryEvent } from '@krikbuzz/shared'

// The delivery cursor cannot describe missed enrichment. Subscribe by
// sequence so that even a paused, older window can be repaired in place.
export function commentaryStore() {
  const lines = createStore(() => new Map<number, CommentaryEvent>())
  const visible = new Map<number, number>()
  function receive(raw: unknown) {
    const parsed = commentaryEvent.safeParse(raw)
    if (!parsed.success || parsed.data.matchId !== 'demo') return
    const item = parsed.data
    const previous = lines.getState().get(item.seq)
    if (previous && (previous.commentaryStatus === 'ready' || item.commentaryStatus !== 'ready'))
      return
    const next = new Map(lines.getState())
    next.set(item.seq, item)
    if (next.size > 96) {
      for (const seq of next.keys())
        if (!visible.has(seq)) {
          next.delete(seq)
          break
        }
    }
    lines.setState(next, true)
  }
  function track(seq: number) {
    visible.set(seq, (visible.get(seq) ?? 0) + 1)
    return () => {
      const n = visible.get(seq) ?? 0
      if (n <= 1) visible.delete(seq)
      else visible.set(seq, n - 1)
    }
  }
  async function reconcile(signal: AbortSignal) {
    const seqs = Array.from(visible.keys()).filter(
      (n) => lines.getState().get(n)?.commentaryStatus !== 'ready',
    )
    if (!seqs.length) return
    try {
      const response = await fetch('/api/matches/demo/commentary?seqs=' + seqs.join(','), {
        cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      })
      if (!response.ok) return
      for (const item of commentaryHistory.parse(await response.json()))
        if (!signal.aborted && seqs.includes(item.seq)) receive(item)
    } catch {
      // Retry on the next reconciliation without disconnecting the score.
    }
  }
  return { lines, receive, track, reconcile }
}
export type CommentaryStore = ReturnType<typeof commentaryStore>
