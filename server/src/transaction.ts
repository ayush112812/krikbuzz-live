import { NodePgTransaction, drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { PgTransactionConfig } from 'drizzle-orm/pg-core'
import pg from 'pg'

// Drizzle starts BEGIN before its transaction try/finally. Own the session
// outside that call and only recycle it after confirmed success.
export async function withClient<T>(pool: pg.Pool, run: (client: pg.PoolClient) => Promise<T>) {
  const client = await pool.connect()
  let broken = false
  let completed = false
  const lost = () => {
    broken = true
  }
  client.on('error', lost)
  try {
    const result = await run(client)
    completed = true
    return result
  } finally {
    client.off('error', lost)
    client.release(broken || !completed)
  }
}

export function databaseTimeout(error: unknown) {
  const cause = error instanceof Error && error.cause ? error.cause : error
  return (
    cause instanceof Error &&
    (/timeout|timed out/i.test(cause.message) ||
      ('code' in cause && ['55P03', '57014'].includes(String(cause.code))))
  )
}

export class CommitUnconfirmed extends Error {
  constructor(cause: unknown) {
    super('Database commit acknowledgement unavailable', { cause })
  }
}

type Transaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0]

export async function matchTransaction<T>(
  db: NodePgDatabase,
  work: (tx: Transaction) => Promise<T>,
  config?: PgTransactionConfig,
) {
  // An existing transaction owns its connection. Nest using a savepoint.
  if (db instanceof NodePgTransaction) return db.transaction(work)
  if (!('$client' in db) || !(db.$client instanceof pg.Pool))
    throw new Error('Expected a database pool')
  return withClient(db.$client, async (client) => {
    let failure: { error: unknown } | undefined
    let committing = false
    try {
      return await drizzle(client).transaction(async (tx) => {
        try {
          // Keep cancellation ahead of pg's 3 s read deadline. These settings
          // expire with this transaction and never affect LISTEN or migration.
          await client.query(`SET LOCAL lock_timeout = '750ms';
            SET LOCAL statement_timeout = '2s';
            SET LOCAL idle_in_transaction_session_timeout = '5s'`)
          const result = await work(tx)
          committing = true
          return result
        } catch (error) {
          failure = { error }
          throw error
        }
      }, config)
    } catch (error) {
      // A failed rollback can mask the original operation. A missing COMMIT
      // reply cannot tell us whether the database persisted a delivery.
      if (committing) throw new CommitUnconfirmed(error)
      throw failure ? failure.error : error
    }
  })
}
