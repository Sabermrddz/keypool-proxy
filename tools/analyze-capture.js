// Summarize the captured failing DSH request + compare shape vs the working CLI capture.
const fs = require('fs');

function summarize(file, label) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const b = j.body !== undefined ? (typeof j.body === 'string' ? JSON.parse(j.body) : j.body) : j;
  console.log(`\n===== ${label} (${file}) =====`);
  console.log('top-level keys:', Object.keys(b).join(', '));
  for (const k of Object.keys(b)) {
    if (k === 'messages' || k === 'tools' || k === 'input') continue;
    const v = JSON.stringify(b[k]);
    console.log(`  ${k}: ${v && v.length > 120 ? v.slice(0, 120) + '...' : v}`);
  }
  const msgs = b.messages || b.input || [];
  console.log(`messages: ${msgs.length}`);
  const roleSeq = msgs.map((m) => m.role).join(',');
  console.log('  role sequence:', roleSeq.slice(0, 300));
  // message-shape anomalies
  msgs.forEach((m, i) => {
    const keys = Object.keys(m).join(',');
    const extra = Object.keys(m).filter((k) => !['role', 'content', 'name', 'tool_call_id', 'tool_calls'].includes(k));
    const ct = typeof m.content === 'string' ? `str(${m.content.length})` : Array.isArray(m.content) ? `arr(${m.content.length})[${[...new Set(m.content.map((p) => p && p.type))].join('|')}]` : typeof m.content;
    const tc = m.tool_calls ? ` tool_calls=${m.tool_calls.length}` : '';
    if (extra.length || (m.role === 'tool' && !m.tool_call_id) || ct.startsWith('arr')) {
      console.log(`  [${i}] role=${m.role} content=${ct}${tc} keys=${keys}${extra.length ? ' EXTRA:' + extra.join(',') : ''}`);
    }
  });
  // tool_calls shapes
  const tcs = [];
  msgs.forEach((m, i) => (m.tool_calls || []).forEach((tc) => tcs.push({ i, keys: Object.keys(tc).join(','), fnKeys: tc.function ? Object.keys(tc.function).join(',') : 'NO-FUNCTION', id: (tc.id || '').slice(0, 12), type: tc.type })));
  if (tcs.length) {
    console.log(`tool_calls total: ${tcs.length}; first:`, JSON.stringify(tcs[0]), 'shapes unique:', JSON.stringify([...new Set(tcs.map((t) => t.keys + '|' + t.fnKeys + '|' + t.type))]));
  }
  // tools
  const tools = b.tools || [];
  console.log(`tools: ${tools.length}`);
  if (tools.length) {
    const shapeKeys = new Set();
    tools.forEach((t) => {
      shapeKeys.add(Object.keys(t).join(','));
      if (t.function) {
        const fk = Object.keys(t.function).sort().join(',');
        shapeKeys.add('fn:' + fk);
      }
    });
    console.log('  tool object key-shapes:', [...shapeKeys].join(' // '));
    console.log('  tool names:', tools.map((t) => (t.function || t).name).join(','));
  }
  return b;
}

const inc = summarize('log/bodies/1798147237484-1-incoming.json', 'DSH INCOMING (failed 6/6)');
const up = summarize('log/bodies/1798147237493-2-upstream.json', 'OUR UPSTREAM ENVELOPE (what gateway 429d)');

// working CLI reference
const cap = JSON.parse(fs.readFileSync('tools/oc-capture-full.json', 'utf8'));
const cliBody = cap.find((c) => c.url === '/v1/chat/completions');
if (cliBody) {
  const b = JSON.parse(cliBody.body);
  console.log('\n===== WORKING CLI REFERENCE =====');
  console.log('top-level keys:', Object.keys(b).join(', '));
  const msgs = b.messages || [];
  console.log('messages:', msgs.length, 'roles:', msgs.map((m) => m.role).join(','));
  console.log('tools:', (b.tools || []).length, 'names:', (b.tools || []).map((t) => t.function.name).join(','));
  const shapeKeys = new Set();
  (b.tools || []).forEach((t) => shapeKeys.add(Object.keys(t).join(',') + '|fn:' + Object.keys(t.function).sort().join(',')));
  console.log('  tool object key-shapes:', [...shapeKeys].join(' // '));
}
