import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'migrations');

/** Применяет SQL-миграции по номерам версий. Каждая миграция — в своей транзакции. */
export async function migrate(pool, { log = console.log } = {}) {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INT PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const files = (await fs.readdir(dir)).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
  const { rows } = await pool.query('SELECT version FROM schema_migrations');
  const done = new Set(rows.map((r) => r.version));
  const applied = [];
  for (const file of files) {
    const version = parseInt(file, 10);
    if (done.has(version)) continue;
    const sql = await fs.readFile(path.join(dir, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(7710300)');
      const again = await client.query('SELECT 1 FROM schema_migrations WHERE version=$1', [version]);
      if (!again.rowCount) {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations(version, name) VALUES ($1,$2)', [version, file]);
        applied.push(file);
        log(`[migrate] применена ${file}`);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw new Error(`Миграция ${file} не применена: ${err.message}`);
    } finally {
      client.release();
    }
  }
  return applied;
}

export async function listMigrations(pool) {
  const { rows } = await pool.query('SELECT version, name, applied_at FROM schema_migrations ORDER BY version');
  return rows;
}
