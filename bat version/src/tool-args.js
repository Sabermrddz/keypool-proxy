'use strict';

// ---------------------------------------------------------------------------
// Tool-argument name normalization (CLI envelope <-> DSH runtime).
//
// The gateway forces us to send the opencode CLI's OWN schemas for the six
// core tool names edit/glob/grep/read/skill/write (client-owned schemas for
// those names 429 — measured, see src/cli-envelope.js header). For glob,
// grep and skill the CLI and DSH parameters are identical, so nothing to do.
// For edit/read/write the CLI uses camelCase (filePath, oldString,
// newString, replaceAll) while DSH's tool executors expect snake_case
// (file_path, old_string, new_string, replace_all). The model therefore
// emits CLI-style argument keys; this module rewrites them back to DSH's on
// the response path — both in the aggregated JSON completion (stream:false
// clients) and inside the live SSE stream (stream:true clients, DSH's mode).
//
// SSE strategy for stream:true: tool-call argument fragments arrive as
// arbitrary string pieces of one JSON object, split across events. We
// forward every event verbatim EXCEPT we blank out tool-call argument
// fragments (appending "" is a no-op for any conforming accumulator) and,
// once an accumulated arguments string parses as complete JSON, emit one
// synthetic chunk carrying the rewritten full arguments for that tool-call
// index. Synthetic chunks are released after the event-terminating blank
// line so they never merge into the same SSE event as a blanked fragment.
// ---------------------------------------------------------------------------

// CLI schema key -> DSH executor key, per colliding tool name.
const RENAMES = {
  edit: { filePath: 'file_path', oldString: 'old_string', newString: 'new_string', replaceAll: 'replace_all' },
  read: { filePath: 'file_path' },
  write: { filePath: 'file_path' },
};

// Rewrite camelCase argument keys to DSH snake_case. `argsText` is the
// tool-call arguments JSON string; returns it unchanged when the tool has no
// rename map or the text is not a JSON object.
function renameToolArgs(toolName, argsText) {
  const map = RENAMES[toolName];
  if (!map || typeof argsText !== 'string' || argsText === '') return argsText;
  let obj;
  try { obj = JSON.parse(argsText); } catch (_) { return argsText; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return argsText;
  let changed = false;
  for (const [from, to] of Object.entries(map)) {
    if (Object.prototype.hasOwnProperty.call(obj, from)) {
      obj[to] = obj[from];
      delete obj[from];
      changed = true;
    }
  }
  return changed ? JSON.stringify(obj) : argsText;
}

// Incremental SSE transformer for the stream:true relay path.
// Usage:
//   const xform = createSseArgRewriter();
//   res.write(xform.feed(textChunk));   // per network chunk
//   res.write(xform.flush());           // at stream end
function createSseArgRewriter() {
  let buf = '';
  // Per tool-call index: accumulated name / arguments / emitted flag.
  const names = new Map();
  const args = new Map();
  const emitted = new Set();
  let fallbackIdx = 0;
  // Synthetic chunks waiting for the current SSE event's blank-line term.
  let pending = [];

  const slot = (idx) => {
    if (!names.has(idx)) { names.set(idx, ''); args.set(idx, ''); }
    return idx;
  };

  const syntheticFor = (template, idx) => {
    const rewritten = renameToolArgs(names.get(idx) || '', args.get(idx) || '');
    const ev = template && typeof template === 'object' ? JSON.parse(JSON.stringify(template)) : {};
    if (!ev.object) ev.object = 'chat.completion.chunk';
    if (!ev.created) ev.created = Math.floor(Date.now() / 1000);
    if (!Array.isArray(ev.choices) || !ev.choices.length) {
      ev.choices = [{ index: 0, delta: {}, finish_reason: null }];
    }
    for (const ch of ev.choices) {
      if (!ch.delta) ch.delta = {};
      ch.delta.tool_calls = [{ index: idx, function: { arguments: rewritten } }];
      ch.finish_reason = ch.finish_reason || null;
    }
    return 'data: ' + JSON.stringify(ev) + '\n\n';
  };

  const flushPending = () => {
    if (!pending.length) return '';
    const out = pending.join('');
    pending = [];
    return out;
  };

  const processLine = (rawLine) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line === '') return '\n' + flushPending(); // event terminator
    if (!line.startsWith('data:')) return rawLine + '\n'; // comments, event:, id:, retry:
    const data = line.slice(5).trim();
    if (data === '' || data === '[DONE]') return rawLine + '\n';
    let obj;
    try { obj = JSON.parse(data); } catch (_) { return rawLine + '\n'; } // keep unparsable frames verbatim
    const choices = obj && obj.choices;
    if (!Array.isArray(choices)) return rawLine + '\n'; // usage-only frames

    let touched = false;
    for (const ch of choices) {
      const tcs = ch && ch.delta && ch.delta.tool_calls;
      if (!Array.isArray(tcs)) continue;
      touched = true;
      for (const frag of tcs) {
        if (!frag || typeof frag !== 'object') continue;
        let idx = Number.isInteger(frag.index) ? frag.index : fallbackIdx++;
        slot(idx);
        if (frag.function && typeof frag.function === 'object') {
          if (typeof frag.function.name === 'string') names.set(idx, names.get(idx) + frag.function.name);
          if (typeof frag.function.arguments === 'string') args.set(idx, args.get(idx) + frag.function.arguments);
          // Blank the fragment: the real (rewritten) arguments arrive in the
          // synthetic chunk once the accumulated JSON is complete.
          frag.function.arguments = '';
        }
        // Emit as soon as the accumulated arguments parse as complete JSON.
        const acc = args.get(idx);
        if (!emitted.has(idx) && acc) {
          try {
            JSON.parse(acc);
            emitted.add(idx);
            pending.push(syntheticFor(obj, idx));
          } catch (_) { /* still partial — keep accumulating */ }
        }
      }
    }
    if (!touched) return rawLine + '\n';
    return 'data: ' + JSON.stringify(obj) + '\n';
  };

  return {
    feed(text) {
      if (!text) return '';
      buf += text;
      let out = '';
      let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        out += processLine(line);
      }
      return out;
    },
    flush() {
      let out = buf ? processLine(buf) : '';
      buf = '';
      // Release anything still pending, then force out any tool-call whose
      // arguments never completed (raw, so no data is lost on truncation).
      out += flushPending();
      for (const [idx, acc] of args) {
        if (!emitted.has(idx) && acc) {
          emitted.add(idx);
          const template = { object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), choices: [{ index: 0, delta: {}, finish_reason: null }] };
          const rewritten = renameToolArgs(names.get(idx) || '', acc);
          if (rewritten !== acc) {
            // Completed-but-unreleased: send rewritten.
            const ev = JSON.parse(JSON.stringify(template));
            ev.choices[0].delta.tool_calls = [{ index: idx, function: { arguments: rewritten } }];
            out += 'data: ' + JSON.stringify(ev) + '\n\n';
          } else {
            // Never parsed as JSON: send the raw accumulation verbatim.
            const ev = JSON.parse(JSON.stringify(template));
            ev.choices[0].delta.tool_calls = [{ index: idx, function: { arguments: acc } }];
            out += 'data: ' + JSON.stringify(ev) + '\n\n';
          }
        }
      }
      return out;
    },
  };
}

module.exports = { RENAMES, renameToolArgs, createSseArgRewriter };