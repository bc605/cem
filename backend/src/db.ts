import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import pg from 'pg'

export type Row = Record<string, unknown>
export interface SqlExecutor {
  query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]>
  exec(sql: string): Promise<void>
}
export interface Database extends SqlExecutor {
  transaction<T>(action: (tx: SqlExecutor) => Promise<T>): Promise<T>
  close(): Promise<void>
}

export async function openDatabase(): Promise<Database> {
  const url = process.env.DATABASE_URL
  if (url) {
    const pool = new pg.Pool({ connectionString: url })
    return {
      async query<T extends Row>(sql: string, params: unknown[] = []) {
        return (await pool.query<T>(sql, params)).rows
      },
      async exec(sql: string) { await pool.query(sql) },
      async transaction<T>(action: (tx: SqlExecutor) => Promise<T>) {
        const client = await pool.connect()
        try {
          await client.query('BEGIN')
          const result = await action({
            async query<R extends Row>(sql: string, params: unknown[] = []) {
              return (await client.query<R>(sql, params)).rows
            },
            async exec(sql: string) { await client.query(sql) }
          })
          await client.query('COMMIT')
          return result
        } catch (error) {
          await client.query('ROLLBACK')
          throw error
        } finally {
          client.release()
        }
      },
      async close() { await pool.end() }
    }
  }
  if (process.env.APP_ENV !== 'development' && process.env.APP_ENV !== 'test') {
    throw new Error('DATABASE_URL is required outside local development')
  }
  const directory = process.env.PGLITE_DIR
  if (directory) await mkdir(dirname(directory), { recursive: true })
  const client = new PGlite(directory)
  return {
    async query<T extends Row>(sql: string, params: unknown[] = []) {
      return (await client.query<T>(sql, params)).rows
    },
    async exec(sql: string) { await client.exec(sql) },
    async transaction<T>(action: (tx: SqlExecutor) => Promise<T>) {
      return client.transaction(async tx => action({
        async query<R extends Row>(sql: string, params: unknown[] = []) {
          return (await tx.query<R>(sql, params)).rows
        },
        async exec(sql: string) { await tx.exec(sql) }
      }))
    },
    async close() { await client.close() }
  }
}
