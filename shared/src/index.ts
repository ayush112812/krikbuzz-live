import { z } from 'zod'

export * from './predictions.js'
export * from './matches.js'
export * from './roster.js'
export * from './scorecard.js'
export * from './chat.js'
export * from './ask.js'
export * from './summary.js'

export const healthResponse = z.strictObject({ status: z.literal('ok') })
export type HealthResponse = z.infer<typeof healthResponse>

const email = z.string().trim().toLowerCase().max(254).pipe(z.email())
const password = z.string().min(1).max(256)
export const loginRequest = z.object({ email, password })
export const signupRequest = loginRequest.extend({
  name: z.string().trim().min(1).max(80),
  password: password.min(8),
})
export const publicUser = z.strictObject({
  id: z.uuid(),
  email,
  name: z.string(),
  role: z.enum(['fan', 'admin']),
})
export const authResponse = z.strictObject({ token: z.string().min(1), user: publicUser })
export type Signup = z.infer<typeof signupRequest>
export type PublicUser = z.infer<typeof publicUser>
export type Session = z.infer<typeof authResponse>
