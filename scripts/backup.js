import fs from 'node:fs/promises';
import path from 'node:path';
import { pool } from '../src/db.js';
import { createBackup, backupName } from '../src/lib/backup.js';
import { audit } from '../src/lib/audit.js';

// npm run backup [папка]  — по умолчанию ./backups
const dir = path.resolve(process.argv[2] || 'backups');
try {
  await fs.mkdir(dir, { recursive: true });
  const gz = await createBackup(pool);
  const file = path.join(dir, backupName());
  await fs.writeFile(file, gz);
  await audit(pool, null, { actor: { actor_id: null, actor_role: 'system', ip: '' }, action: 'BACKUP', entity: 'database', field: 'file', newValue: path.basename(file) });
  console.log(`Резервная копия сохранена: ${file} (${(gz.length / 1024).toFixed(1)} КБ)`);
} catch (err) {
  console.error('Ошибка резервного копирования:', err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
