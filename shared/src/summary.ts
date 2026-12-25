import { z } from 'zod'
const seq = z.int().positive()
const highlight = z.strictObject({ text: z.string().min(1).max(400), from: seq, through: seq })
const line = z.strictObject({
  type: z.literal('innings_summary'),
  matchId: z.string(),
  gameId: seq,
  innings: z.literal([1, 2]),
  finalSeq: seq,
  battingTeam: z.string(),
  runs: z.int().nonnegative(),
  wickets: z.int().min(0).max(10),
  overs: z.string(),
})
export const inningsSummary = z
  .discriminatedUnion('status', [
    line.extend({
      status: z.literal('ready'),
      summary: z.string().min(1).max(500),
      highlights: z.tuple([highlight, highlight, highlight]),
    }),
    line.extend({
      status: z.enum(['pending', 'delayed', 'failed']),
      summary: z.null(),
      highlights: z.null(),
    }),
  ])
  .refine(
    (s) =>
      !s.highlights ||
      (new Set(s.highlights.map((h) => h.text)).size === 3 &&
        s.highlights.every((h) => h.from <= h.through && h.through <= s.finalSeq)),
  )
export type InningsSummary = z.infer<typeof inningsSummary>
export const summaryPage = z.strictObject({ summaries: z.array(inningsSummary).max(8) })
