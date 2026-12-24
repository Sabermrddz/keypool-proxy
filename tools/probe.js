// Probe: does the gateway reject requests by SIZE (max_tokens / prompt length)?
const BASE = 'http://127.0.0.1:8787/v1/chat/completions';

async function t(name, body) {
  const t0 = Date.now();
  try {
    const res = await fetch(BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sk-dummy' },
      body: JSON.stringify(body),
    });
    const text = (await res.text()).slice(0, 140);
    console.log(`${name} => ${res.status} (${Date.now() - t0}ms) ${text}`);
  } catch (e) {
    console.log(`${name} => ERR ${e.message} (${Date.now() - t0}ms)`);
  }
}

(async () => {
  const base = { model: 'deepseek-v4.1-flash-free', stream: false };
  await t('small-max1k        ', { ...base, max_tokens: 1024, messages: [{ role: 'user', content: 'Say ok' }] });
  await t('big-max128k        ', { ...base, max_tokens: 128000, messages: [{ role: 'user', content: 'Say ok' }] });
  await t('big-max32k         ', { ...base, max_tokens: 32768, messages: [{ role: 'user', content: 'Say ok' }] });
  await t('big-max16k         ', { ...base, max_tokens: 16384, messages: [{ role: 'user', content: 'Say ok' }] });
  const big = 'The quick brown fox jumps over the lazy dog. '.repeat(4000); // ~20k tokens
  await t('small-max+bigprompt', { ...base, max_tokens: 1024, messages: [{ role: 'user', content: big }] });
})();
