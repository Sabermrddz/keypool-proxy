const { buildUpstreamBody, CORE_TOOLS, SYSTEM_PROMPT } = require('../src/cli-envelope');
const dshStyle = {
  model: 'deepseek-v4.1-flash-free',
  messages: [
    { role: 'system', content: 'X'.repeat(50000) },
    { role: 'user', content: 'hello' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'tc1', type: 'function', function: { name: 'my_weird_tool', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'tc1', content: 'result' },
    { role: 'user', content: 'again' }
  ],
  tools: [{ type: 'function', function: { name: 'my_weird_tool', parameters: {} } }, { type: 'function', function: { name: 'bash', parameters: {} } }],
  tool_choice: 'required',
  max_tokens: 16384,
  temperature: 0.7,
  stream: false
};
const out = buildUpstreamBody(dshStyle, 'deepseek-v4.1-flash-free', { strict: true });
console.log('system is captured prompt verbatim:', out.messages[0].content === SYSTEM_PROMPT);
console.log('system count:', out.messages.filter(m => m.role === 'system').length);
console.log('tools === captured 11:', JSON.stringify(out.tools) === JSON.stringify(CORE_TOOLS));
console.log('tool_choice:', out.tool_choice, '| max_tokens:', out.max_tokens, '| stream:', out.stream);
console.log('roles sent:', out.messages.map(m => m.role).join(','));
console.log('orphan tool_calls stripped:', out.messages.every(m => !m.tool_calls && m.tool_call_id === undefined));
console.log('extra keys leaked:', Object.keys(out).filter(k => !['model','messages','tools','tool_choice','max_tokens','stream'].includes(k)));
