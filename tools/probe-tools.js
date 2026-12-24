// Probe: does the gateway reject requests carrying TOOLS (agent-style)?
const BASE = 'http://127.0.0.1:8787/v1/chat/completions';

const tinyTool = {
  type: 'function',
  function: {
    name: 'get_weather',
    description: 'Get the weather for a city',
    parameters: {
      type: 'object',
      properties: { city: { type: 'string', description: 'City name' } },
      required: ['city'],
    },
  },
};

async function t(name, body) {
  const t0 = Date.now();
  try {
    const res = await fetch(BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sk-dummy' },
      body: JSON.stringify(body),
    });
    const text = (await res.text()).slice(0, 200);
    console.log(`${name} => ${res.status} (${Date.now() - t0}ms) ${text}`);
  } catch (e) {
    console.log(`${name} => ERR ${e.message} (${Date.now() - t0}ms)`);
  }
}

(async () => {
  const base = { model: 'deepseek-v4.1-flash-free', stream: false, max_tokens: 1024 };
  const msgs = [{ role: 'user', content: 'Say ok' }];

  // 1. baseline, no tools
  await t('no-tools            ', { ...base, messages: msgs });
  // 2. one tiny tool
  await t('one-tool            ', { ...base, messages: msgs, tools: [tinyTool] });
  // 3. system prompt + tool (agent-style)
  await t('system+tool         ', {
    ...base,
    messages: [
      { role: 'system', content: 'You are a helpful coding agent. Use tools when needed. Be concise.' },
      ...msgs,
    ],
    tools: [tinyTool],
  });
  // 4. many tools (28, like the CLI envelope)
  const many = [];
  for (let i = 0; i < 28; i++) {
    many.push({ ...tinyTool, function: { ...tinyTool.function, name: `tool_${i}` } });
  }
  await t('28-tools            ', { ...base, messages: msgs, tools: many });
  // 5. tool_choice forced
  await t('tool+tool_choice    ', { ...base, messages: msgs, tools: [tinyTool], tool_choice: 'auto' });
})();
