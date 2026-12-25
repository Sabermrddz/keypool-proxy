// Why did session fit find 0 samples? Inspect raw session rows + check id shapes and time types.
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('C:/Users/sober/.local/share/opencode/opencode.db', { readOnly: true });

const rows = db.prepare('SELECT id, time_created, typeof(time_created) tc, time_updated FROM session ORDER BY time_created ASC LIMIT 5').all();
console.log('oldest sessions:');
for (const r of rows) console.log(JSON.stringify(r, (k, v) => typeof v === 'bigint' ? String(v) : v));
const rows2 = db.prepare('SELECT id, time_created, typeof(time_created) tc FROM session ORDER BY time_created DESC LIMIT 5').all();
console.log('newest sessions:');
for (const r of rows2) console.log(JSON.stringify(r, (k, v) => typeof v === 'bigint' ? String(v) : v));
const cnt = db.prepare("SELECT COUNT(*) c FROM session WHERE id LIKE 'ses_%'").get();
console.log('ses_% count:', cnt);
const cnt2 = db.prepare('SELECT COUNT(*) c FROM session').get();
console.log('total:', cnt2);

// also: message table oldest/newest for epoch sanity
const m = db.prepare("SELECT id, time_created FROM message WHERE id LIKE 'msg_%' ORDER BY time_created ASC LIMIT 2").all();
const m2 = db.prepare("SELECT id, time_created FROM message WHERE id LIKE 'msg_%' ORDER BY time_created DESC LIMIT 2").all();
console.log('oldest msgs:', JSON.stringify(m));
console.log('newest msgs:', JSON.stringify(m2));