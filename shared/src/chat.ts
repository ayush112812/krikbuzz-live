import { z } from 'zod'

export const chatLimit = 280
export const chatPageSize = 40
export const chatLength = (text: string) => Array.from(text).length
const text = z
  .string()
  .trim()
  .min(1)
  .refine(
    (value) =>
      chatLength(value) <= chatLimit &&
      !/[\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(value) &&
      /[^\s\p{Cf}\p{M}]/u.test(value),
  )
export const chatRequest = z.strictObject({ text })
export const chatMessage = chatRequest.extend({
  id: z.int().positive(),
  position: z.int().positive(),
  matchId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  gameId: z.int().positive(),
  userId: z.uuid(),
  displayName: z.string().min(1).max(80),
  createdAt: z.iso.datetime(),
})
export const chatEvent = chatMessage.extend({ type: z.literal('chat') })
export const chatSync = z.strictObject({
  type: z.literal('chat_sync'),
  matchId: chatMessage.shape.matchId,
  through: z.int().positive(),
})
export const chatHistory = z.strictObject({
  messages: z.array(chatMessage).max(chatPageSize),
  hasMore: z.boolean(),
})
export type ChatMessage = z.infer<typeof chatMessage>
