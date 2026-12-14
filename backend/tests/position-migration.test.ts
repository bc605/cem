import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { openDatabase } from '../src/db.js'
import { migrate } from '../src/migrate.js'

test('upgrade preserves old positions and reconciles only duplicate codes', async () => {
  process.env.APP_ENV = 'test'
  delete process.env.DATABASE_URL
  delete process.env.PGLITE_DIR
  const db = await openDatabase()
  try {
    await db.exec('CREATE TABLE schema_migrations (filename text PRIMARY KEY, checksum text NOT NULL)')
    for (const filename of ['0001_core.sql', '0002_positions.sql']) {
      const sql = await readFile(new URL('../migrations/' + filename, import.meta.url), 'utf8')
      await db.exec(sql)
      await db.query('INSERT INTO schema_migrations VALUES ($1,$2)', [
        filename, createHash('sha256').update(sql).digest('hex')
      ])
    }
    await db.exec(`INSERT INTO companies (name,code) VALUES ('A','A'),('B','B');
      INSERT INTO positions (company_id,code,name) VALUES
      (1,'ABCD_0001','one'),(2,'ABCD_0001','two'),(2,'LEGACY','three')`)
    await migrate(db)
    const rows = await db.query<{ code: string; name: string }>('SELECT code,name FROM positions ORDER BY id')
    assert.deepEqual(rows.map(row => row.name), ['one','two','three'])
    assert.equal(rows[0]?.code, 'ABCD_0001')
    assert.match(rows[1]!.code, /^[A-Z]{4}_\d{4}$/)
    assert.notEqual(rows[1]?.code, rows[0]?.code)
    assert.equal(rows[2]?.code, 'LEGACY')
    await migrate(db)
    assert.equal((await db.query("SELECT id FROM audit_events WHERE actor='migration'")).length, 1)
  } finally { await db.close() }
})
