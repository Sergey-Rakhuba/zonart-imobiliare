import zlib from 'node:zlib';

export const TABLES = [
  'schema_migrations', 'users', 'listings', 'listing_photos', 'leads', 'calendar_events', 'event_reschedules',
  'favorites', 'cart_items', 'listing_views', 'purchases', 'contact_messages', 'site_texts', 'slides', 'audit_logs', 'site_visits',
];

/**
 * Резервная копия всех таблиц в JSON (бинарные поля — base64), сжатая gzip.
 * Не требует pg_dump, поэтому работает и локально, и на бесплатном хостинге.
 */
export async function createBackup(pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const out = { app: 'zonart-imobiliare', created_at: new Date().toISOString(), tables: {} };
    for (const t of TABLES) {
      const { rows } = await client.query(`SELECT * FROM ${t}`);
      out.tables[t] = rows.map((r) => {
        const o = {};
        for (const [k, v] of Object.entries(r)) o[k] = Buffer.isBuffer(v) ? { $base64: v.toString('base64') } : v;
        return o;
      });
    }
    await client.query('COMMIT');
    return zlib.gzipSync(Buffer.from(JSON.stringify(out)));
  } finally {
    client.release();
  }
}

export function backupName() {
  return `zonart-backup-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json.gz`;
}
