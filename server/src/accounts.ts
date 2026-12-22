import { randomBytes } from 'node:crypto'
import { argon2id, hash, verify } from 'argon2'
import { eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { PublicUser, Signup } from '@krikbuzz/shared'
import { users } from './schema.js'

const profile = { id: users.id, email: users.email, name: users.name, role: users.role }

function hashPassword(password: string) {
  return hash(password, { type: argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 })
}

export async function createAccount(db: NodePgDatabase, input: Signup, role: PublicUser['role']) {
  const passwordHash = await hashPassword(input.password)
  const [user] = await db
    .insert(users)
    .values({ email: input.email, name: input.name, passwordHash, role })
    .onConflictDoNothing({ target: users.email })
    .returning(profile)
  return user
}

export function findUser(db: NodePgDatabase, id: string) {
  return db
    .select(profile)
    .from(users)
    .where(eq(users.id, id))
    .then((rows) => rows[0])
}

export async function passwordLogin(db: NodePgDatabase) {
  // Missing accounts still incur the same Argon2 verification cost.
  const dummy = await hashPassword(randomBytes(32).toString('hex'))
  return async (email: string, password: string) => {
    const [account] = await db
      .select({ user: profile, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.email, email))
    const valid = await verify(account?.passwordHash ?? dummy, password)
    return valid ? account?.user : undefined
  }
}
