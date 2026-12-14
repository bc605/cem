import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import type { Database } from './db.js'

const migrationDirectory = fileURLToPath(new URL('../migrations/', import.meta.url))

export async function migrate(db: Database): Promise<void> {
  await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    filename text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
  )`)
  for (const filename of (await readdir(migrationDirectory)).filter(x => x.endsWith('.sql')).sort()) {
    const sql = await readFile(join(migrationDirectory, filename), 'utf8')
    const checksum = createHash('sha256').update(sql).digest('hex')
    const existing = await db.query<{ checksum: string }>(
      'SELECT checksum FROM schema_migrations WHERE filename = $1', [filename]
    )
    if (existing[0]) {
      if (existing[0].checksum !== checksum) throw new Error(`Migration changed after apply: ${filename}`)
      continue
    }
    await db.transaction(async tx => {
      await tx.exec(sql)
      await tx.query('INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)', [filename, checksum])
    })
  }
}
