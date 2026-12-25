// Read session creation times from opencode.db via built-in node:sqlite, fit the id time-field.
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('C:/Users/sober/.local/share/opencode/opencode.db', { readOnly: true });

const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
console.log('tables:', tables.map(t => t.name).join(', '));

// find a sessions-ish table
let sessTable = null;
for (const cand of ['session', 'sessions']) {
  if (tables.some(t => t.name === cand)) { sessTable = cand; break; }
}
if (!sessTable) {
  // dump schema of first few tables
  for (const t of tables.slice(0, 10)) {
    const s = db.prepare("SELECT sql FROM sqlite_master WHERE name=?").get(t.name);
    console.log('---', t.name, ':', (s && s.sql || '').slice(0, 200));
  }
  process.exit(0);
}
console.log('using table:', sessTable);
const cols = db.prepare(`PRAGMA table_info(${sessTable})`).all();
console.log('columns:', cols.map(c => c.name).join(', '));
const rows = db.prepare(`SELECT * FROM ${sessTable} LIMIT 3`).all();
console.log('sample row:', JSON.stringify(rows[0], (k, v) => typeof v === 'bigint' ? String(v) : v).slice(0, 500));