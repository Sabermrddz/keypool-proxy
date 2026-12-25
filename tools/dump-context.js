// Dump readable code context around key anchors in the opencode.exe JS bundle.
const fs = require('fs');
const buf = fs.readFileSync('C:/Users/sober/AppData/Roaming/npm/node_modules/opencode-ai/bin/opencode.exe');
const s = buf.toString('latin1');
const anchors = ['"x-opencode-session"', '"x-opencode-client"', 'session.affected', 'session.updated', 'message.part.updated', 'Identifier', 'descending()'];
for (const a of anchors) {
  let i = -1, n = 0;
  while (n < 3) {
    i = s.indexOf(a, i + 1); if (i < 0) break; n++;
    console.log('### ' + a + ' @' + i);
    console.log(s.slice(Math.max(0, i - 250), i + 350).replace(/[^\x20-\x7e\n]/g, '.'));
    console.log('');
  }
  if (n === 0) console.log('### ' + a + ' -> not found\n');
}