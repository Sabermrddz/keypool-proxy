// Probe: find the context-size threshold that triggers 429 FreeUsageLimitError.
// "The quick brown fox jumps over the lazy dog. " ~ 10 tokens per repeat.
const BASE = 'http://127.0.0.1:8787/v1/chat/completions';

async function t(name, body) {
  const t0 = Date.now();
  try {
    const res = await fetch(BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sk-dummy' },
      body: JSON.stringify(body),
    });
    const text = (await res.text()).slice(0, 160);
    console.log(`${name} => ${res.status} (${Date.now() - t0}ms) ${text}`);
  } catch (e) {
    console.log(`${name} => ERR ${e.message} (${Date.now() - t0}ms)`);
  }
}

(async () => {
  const base = { model: 'deepseek-v4.1-flash-free', stream: false, max_tokens: 64 };
  const phrase = 'The quick brown fox jumps over the lazy dog. ';
  for (const reps of [3000, 5000, 7000, 10000, 14000]) {
    const approxTokens = reps * 10;
    const content = phrase.repeat(reps) + ' Reply with exactly: ok';
    await t(`~${String(approxTokens).padStart(6)}k tokens  `, { ...base, messages: [{ role: 'user', content }] });
  }
})();
