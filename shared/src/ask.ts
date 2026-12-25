import { z } from 'zod'

export const questionLimit = 200
export const askRequest = z.strictObject({
  question: z
    .string()
    .trim()
    .min(1)
    .max(questionLimit)
    .refine((q) => !/[\p{C}\u2028\u2029]/u.test(q) && /[\p{L}\p{N}]/u.test(q)),
})
const seq = z.int().positive()
const innings = z.literal([1, 2])
export const askResponse = z.strictObject({
  answer: z.string().min(1),
  status: z.enum(['answered', 'empty', 'missing', 'clarify', 'unsupported']),
  matchId: z.string(),
  gameId: seq,
  innings,
  asOfSeq: z.int().nonnegative(),
  overs: z.string(),
  evidence: z
    .array(
      z.strictObject({
        source: z.string(),
        scope: z.string(),
        from: seq.nullable(),
        through: seq.nullable(),
        samples: z
          .array(z.strictObject({ seq, innings, overs: z.string(), detail: z.string() }))
          .max(4),
      }),
    )
    .max(3),
})
export type AskResponse = z.infer<typeof askResponse>
