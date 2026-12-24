'use strict';
// Throwaway diagnostic: probe several free models directly against the
// gateway to find which quota buckets are still alive.
const cli = require('../src/cli-envelope');

async function probe(model) {
  const h = cli.buildCliHeaders({ sessionId: 'ses_d5c8da0ebffe2XoMNJU4Yi3aXK' });
  const r = await fetch('https://opencode.ai/inference/openai/v1/chat/completions', {
    method: 'POST',
    headers: h,
    body: JSON.stringify({ model, messages: [{ role: 'user', content: 'say pong' }], tools: [], tool_choice: 'auto', max_tokens: 16, stream: true }),
  });
  const t = await r.text();
  let out = '';
  if (r.status === 200) {
    const m = t.match(/"text":"([^"]{0,40})/);
    out = 'STREAM OK ' + (m ? '(first text: ' + m[1] + ')' : '');
  } else {
    let e = {};
    try { e = JSON.parse(t || '{}'); } catch { /* non-JSON */ }
    out = (e.error && e.error.type) || t.slice(0, 60);
  }
  console.log(model.padEnd(36) + ' -> ' + r.status + ' ' + out);
}

(async () => {
  for (const m of [
    'muse-spark-1.3-contributor-free',
    'deepseek-v4.1-flash-free',
    'mimo-v2.6-flash-free',
    'glm-5.3-flash-free',
    'minimax-m3.1-flash-free',
    'hy4-flash-free',
  ]) {
    try { await probe(m); } catch (e) { console.log(m, 'ERR', e.message); }
    await new Promise((r) => setTimeout(r, 1500));
  }
})();
