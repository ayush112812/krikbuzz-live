import { z } from 'zod'

export const questionLimit = 200

// Only whole, standalone messages qualify. A preface on a match question
// must leave its usual interpretation, admission and error handling intact.
export function askRedirect(question: string) {
  const text = question
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[\p{P}\s]+/gu, ' ')
    .trim()
  if (
    /^(?:fuck (?:off|you)|piss off|screw you|go to hell|you suck)$/.test(text) ||
    /^(?:(?:you|you are|youre) )?(?:an? )?(?:idiot|moron|asshole|jerk|stupid idiot)$/.test(text)
  )
    return 'Please keep it respectful. I can help with questions about this match.'

  if (
    /^(?:please )?(?:get lost|go away|leave me alone|shut up|buzz off)(?: please)?$/.test(text) ||
    /^(?:please )?(?:tell me (?:a joke|a story)|sing (?:me )?a song|write (?:me )?a poem)$/.test(
      text,
    ) ||
    /^(?:what is|whats) the (?:capital of [a-z]+(?: [a-z]+){0,2}|weather(?: like)?(?: today)?)$/.test(
      text,
    )
  )
    return 'I can answer questions about this match. Try asking who has scored the most runs.'
}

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
