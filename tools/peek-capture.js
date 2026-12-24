const fs = require('fs');
const up = JSON.parse(fs.readFileSync('log/bodies/1798147237493-2-upstream.json', 'utf8'));
console.log('=== upstream headers of the FAILED request ===');
const h = up.headers || {};
for (const k of Object.keys(h)) console.log(`  ${k}: ${String(h[k]).slice(0, 80)}`);
console.log('  url:', up.url);

const inc = JSON.parse(fs.readFileSync('log/bodies/1798147237484-1-incoming.json', 'utf8'));
const b = typeof inc.body === 'string' ? JSON.parse(inc.body) : inc;
const msgs = b.messages || [];
console.log('\n=== DSH incoming message previews ===');
msgs.forEach((m, i) => {
  const txt = typeof m.content === 'string' ? m.content : (m.content || []).map((p) => p.text || JSON.stringify(p).slice(0, 50)).join('');
  console.log(`\n[${i}] role=${m.role} len=${txt.length}`);
  console.log('  HEAD:', JSON.stringify(txt.slice(0, 220)));
  if (txt.length > 300) console.log('  TAIL:', JSON.stringify(txt.slice(-160)));
});
