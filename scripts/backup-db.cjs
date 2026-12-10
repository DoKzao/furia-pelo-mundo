'use strict';
// Backup consistente do banco (VACUUM INTO) com conferência de integridade e contagens.
// Uso: BK=/caminho/destino.sqlite DB=/caminho/mapa.sqlite node scripts/backup-db.cjs
const { DatabaseSync } = require('node:sqlite');

const { DB, BK } = process.env;
if (!DB || !BK) { console.error('defina DB e BK'); process.exit(1); }
if (!/^[\w./-]+$/.test(BK)) { console.error('caminho de backup inválido'); process.exit(1); }

const src = new DatabaseSync(DB);
src.exec(`VACUUM INTO '${BK}'`);
src.close();

const b = new DatabaseSync(BK, { readOnly: true });
const ok = b.prepare('PRAGMA integrity_check').get().integrity_check;
const tables = b.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
const counts = {};
for (const t of ['venues', 'matches', 'fans', 'rsvps', 'checkins', 'groups']) {
  if (tables.includes(t)) counts[t] = b.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
}
b.close();
console.log('backup:', BK, '| integridade:', ok, '|', JSON.stringify(counts));
if (ok !== 'ok') process.exit(1);
