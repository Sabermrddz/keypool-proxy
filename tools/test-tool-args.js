'use strict';
// Unit test for src/tool-args.js: renameToolArgs + the SSE argument rewriter.
// Simulates a gateway SSE stream whose tool-call argument fragments arrive
// split across events AND across network chunks, then replays it through a
// conforming client accumulator and checks the final arguments.
const assert = require('assert');
const { renameToolArgs, createSseArgRewriter } = require('../src/tool-args');

// --- renameToolArgs ---------------------------------------------------------
// Key ORDER is irrelevant; compare parsed objects.
const eq = (a, b, msg) => assert.deepStrictEqual(JSON.parse(a), b, msg);
eq(renameToolArgs('read', JSON.stringify({ filePath: 'a.txt', offset: 2 })),
  { file_path: 'a.txt', offset: 2 });
eq(renameToolArgs('edit', JSON.stringify({ filePath: 'a', oldString: 'x', newString: 'y', replaceAll: false })),
  { file_path: 'a', old_string: 'x', new_string: 'y', replace_all: false });
eq(renameToolArgs('write', JSON.stringify({ filePath: 'a', content: 'z' })),
  { file_path: 'a', content: 'z' });
assert.strictEqual(renameToolArgs('glob', JSON.stringify({ pattern: '*', path: '.' })),
  JSON.stringify({ pattern: '*', path: '.' }), 'glob has no renames');
assert.strictEqual(renameToolArgs('bash', JSON.stringify({ filePath: 'keep' })),
  JSON.stringify({ filePath: 'keep' }), 'non-colliding tools untouched');
assert.strictEqual(renameToolArgs('read', 'not json'), 'not json', 'unparsable passes through');
console.log('renameToolArgs: OK');

// --- SSE rewriter ------------------------------------------------------------
const mk = (delta, finish) => 'data: ' + JSON.stringify({
  id: 'gen-1', object: 'chat.completion.chunk', created: 1, model: 'm',
  choices: [{ index: 0, delta, finish_reason: finish || null }],
}) + '\n\n';

const fullArgs = JSON.stringify({ file_path: 'C:\\notes\\a.txt', offset: 3 });
const camelArgs = JSON.stringify({ filePath: 'C:\\notes\\a.txt', offset: 3 });
const pieces = [];
for (let i = 0; i < camelArgs.length; i += 7) pieces.push(camelArgs.slice(i, i + 7));

let sse = mk({ role: 'assistant', content: '' });
sse += mk({ content: 'hello ' });
sse += mk({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'read', arguments: '' } }] });
for (const p of pieces) sse += mk({ tool_calls: [{ index: 0, function: { arguments: p } }] });
sse += mk({ content: '' }, 'tool_calls');
sse += 'data: [DONE]\n\n';

// Feed in adversarial chunk sizes (splits mid-line, mid-event).
const xform = createSseArgRewriter();
let out = '';
for (let i = 0; i < sse.length; i += 13) out += xform.feed(sse.slice(i, i + 13));
out += xform.feed('') + xform.flush();

// Client-side accumulation, as any OpenAI-compatible client does it.
const acc = { content: '', args: {}, names: {} };
for (const line of out.split('\n')) {
  if (!line.startsWith('data:')) continue;
  const data = line.slice(5).trim();
  if (!data || data === '[DONE]') continue;
  const ev = JSON.parse(data);
  const d = ev.choices[0].delta;
  if (typeof d.content === 'string') acc.content += d.content;
  for (const frag of d.tool_calls || []) {
    const idx = frag.index;
    if (frag.function && frag.function.name) acc.names[idx] = (acc.names[idx] || '') + frag.function.name;
    if (frag.function && typeof frag.function.arguments === 'string') acc.args[idx] = (acc.args[idx] || '') + frag.function.arguments;
  }
}
assert.strictEqual(acc.content, 'hello ', 'content deltas must pass through intact');
assert.strictEqual(acc.names[0], 'read', 'tool name must survive');
assert.deepStrictEqual(JSON.parse(acc.args[0]), { file_path: 'C:\\notes\\a.txt', offset: 3 },
  'arguments must arrive complete and snake_case, got: ' + acc.args[0]);
assert.ok(!acc.args[0].includes('filePath'), 'no camelCase leakage');
console.log('SSE rewriter: OK');

// Truncated stream: arguments never complete -> raw accumulation must still land.
const xform2 = createSseArgRewriter();
let out2 = xform2.feed(mk({ tool_calls: [{ index: 0, id: 'c', type: 'function', function: { name: 'write', arguments: '{"file' } }] })) + xform2.flush();
const acc2 = { args: '' };
for (const line of out2.split('\n')) {
  if (!line.startsWith('data:')) continue;
  const data = line.slice(5).trim();
  if (!data || data === '[DONE]') continue;
  const d = JSON.parse(data).choices[0].delta;
  for (const frag of d.tool_calls || []) if (typeof frag.function?.arguments === 'string') acc2.args += frag.function.arguments;
}
assert.strictEqual(acc2.args, '{"file', 'truncated arguments must not be lost');
console.log('truncation fallback: OK');
console.log('ALL OK');
