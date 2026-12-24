// Quick verification: one sequential request, then a burst of 3 concurrent
// streaming requests (mimics what DSH does). Prints the final outcome of each.
const BASE = (process.env.TEST_BASE || 'http://127.0.0.1:8787') + '/v1/chat/completions';

function body(stream) {
  return JSON.stringify({
    model: 'deepseek-v4.1-flash-free',
    stream,
    messages: [{ role: 'user', content: 'Reply with exactly: ok' }],
    max_tokens: 1024,
  });
}

async function one(stream, tag) {
  const t0 = Date.now();
  try {
    const res = await fetch(BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sk-dummy' },
      body: body(stream),
    });
    if (stream) {
      // consume the SSE stream fully
      const reader = res.body.getReader();
      let chunks = 0;
      for (;;) {
        const { done } = await reader.read();
        if (done) break;
        chunks++;
      }
      console.log(`${tag}: HTTP ${res.status} (streamed ${chunks} chunks) in ${Date.now() - t0}ms`);
    } else {
      const j = await res.json();
      console.log(`${tag}: HTTP ${res.status} reply=${JSON.stringify(j.choices?.[0]?.message?.content || j.error || '').slice(0, 80)} in ${Date.now() - t0}ms`);
    }
  } catch (e) {
    console.log(`${tag}: FAILED ${e.message} in ${Date.now() - t0}ms`);
  }
}

(async () => {
  await one(false, 'sequential');
  await Promise.all([one(true, 'burst-1'), one(true, 'burst-2'), one(true, 'burst-3')]);
})();
