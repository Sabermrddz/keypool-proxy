'use strict';
// Live end-to-end probe: sends a tool-forcing stream:true request through the
// RUNNING proxy (:8787) and verifies (a) HTTP 200 from the gateway via the
// envelope, (b) the relayed SSE stream carries a read-tool call whose
// arguments use DSH snake_case (file_path), proving src/tool-args.js works on
// the live relay path.
const fs = require('fs');
const path = require('path');

const inc = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'log/bodies/1798147237484-1-incoming.json'), 'utf8'));
const model = inc.model || 'deepseek-v4.1-flash-free';
const noStream = process.argv.includes('--nostream');
const realMessages = process.argv.includes('--real');

const payload = {
  model,
  stream: !noStream,
  messages: realMessages ? inc.messages : [
    { role: 'system', content: 'You are a coding assistant. You must use the provided tools.' },
    { role: 'user', content: 'Call the read tool on the file C:\\Users\\sober\\Desktop\\hermes\\keypool-proxy\\.env right now. You MUST use the read tool (do NOT use grep, glob or any other tool) for this first step. After the tool result arrives, reply with only the PORT value.' },
  ],
  tools: inc.tools,
};

async function main() {
  const t0 = Date.now();
  const res = await fetch('http://127.0.0.1:8787/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(payload),
  });
  console.log('HTTP', res.status, 'content-type:', res.headers.get('content-type'));
  if (!res.ok) {
    console.log('BODY:', (await res.text()).slice(0, 400));
    process.exit(1);
  }
  if (realMessages && !noStream) {
    // Full-fidelity shape check: just confirm the proxy relays a 200 SSE stream.
    const decoder = new TextDecoder();
    let bytes = 0, events = 0, finish = null;
    for await (const chunk of res.body) {
      bytes += chunk.length;
      for (const line of decoder.decode(chunk, { stream: true }).split('\n')) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        events++;
        try { const ev = JSON.parse(data); if (ev.choices && ev.choices[0] && ev.choices[0].finish_reason) finish = ev.choices[0].finish_reason; } catch {}
      }
    }
    console.log(`real-message replay: ${bytes} bytes, ${events} sse events, finish=${finish}`);
    console.log(events > 0 ? 'RESULT: PASS (production-shape request relayed 200)' : 'RESULT: FAIL (no events)');
    process.exit(events > 0 ? 0 : 1);
  }

  if (noStream) {
    const json = await res.json();
    const msg = json.choices && json.choices[0] && json.choices[0].message;
    if (!msg) { console.log('no message in completion:', JSON.stringify(json).slice(0, 300)); process.exit(1); }
    console.log('content tail:', JSON.stringify((msg.content || '').slice(-120)));
    let pass = true, sawRead = false;
    for (const tc of msg.tool_calls || []) {
      const name = tc.function && tc.function.name;
      const argsText = tc.function && tc.function.arguments;
      console.log(`tool_call ${name} args=${String(argsText).slice(0, 160)}`);
      if (name === 'read') {
        sawRead = true;
        let parsed = null; try { parsed = JSON.parse(argsText); } catch {}
        if (!parsed || !('file_path' in parsed) || ('filePath' in parsed)) pass = false;
      }
    }
    if (!sawRead) console.log('NOTE: model did not call read');
    console.log(pass && sawRead ? 'RESULT: PASS (200 + snake_case read args, stream:false)' : (sawRead ? 'RESULT: FAIL' : 'RESULT: INCONCLUSIVE'));
    process.exit(pass && sawRead ? 0 : (sawRead ? 1 : 2));
  }

  const decoder = new TextDecoder();
  let buf = '';
  const acc = { content: '', names: {}, args: {}, finish: null, events: 0 };
  const feed = (text) => {
    buf += text;
    let nl;
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).replace(/\r$/, '');
      buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      let ev; try { ev = JSON.parse(data); } catch { continue; }
      acc.events++;
      for (const ch of ev.choices || []) {
        const d = ch.delta || {};
        if (typeof d.content === 'string') acc.content += d.content;
        for (const frag of d.tool_calls || []) {
          const idx = Number.isInteger(frag.index) ? frag.index : 0;
          if (frag.function) {
            if (frag.function.name) acc.names[idx] = (acc.names[idx] || '') + frag.function.name;
            if (typeof frag.function.arguments === 'string') acc.args[idx] = (acc.args[idx] || '') + frag.function.arguments;
          }
        }
        if (ch.finish_reason) acc.finish = ch.finish_reason;
      }
    }
  };
  if (res.body) for await (const chunk of res.body) feed(decoder.decode(chunk, { stream: true }));
  feed(decoder.decode());

  console.log(`elapsed ${Date.now() - t0}ms, sse events: ${acc.events}, finish: ${acc.finish}`);
  console.log('content tail:', JSON.stringify(acc.content.slice(-120)));
  let pass = true;
  let sawRead = false;
  for (const idx of Object.keys(acc.args)) {
    const name = acc.names[idx] || '?';
    let parsed = null;
    try { parsed = JSON.parse(acc.args[idx]); } catch { /* incomplete */ }
    console.log(`tool[${idx}] ${name} args=${acc.args[idx].slice(0, 160)}`);
    if (name === 'read') {
      sawRead = true;
      if (!parsed || !('file_path' in parsed) || ('filePath' in parsed)) pass = false;
    }
  }
  if (!sawRead) { console.log('NOTE: model did not call read (may have answered directly)'); }
  console.log(pass && sawRead ? 'RESULT: PASS ✅ (200 + snake_case read tool args on live SSE)' : (sawRead ? 'RESULT: FAIL ❌ (arg shape wrong)' : 'RESULT: INCONCLUSIVE (no tool call)'));
  process.exit(pass && sawRead ? 0 : (sawRead ? 1 : 2));
}

main().catch((err) => { console.error('probe error:', err.message); process.exit(1); });
