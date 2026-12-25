// Find the exact time encoding: search binary for Date.now()/1000 patterns and the Identifier-adjacent encoder.
const fs = require('fs');
const buf = fs.readFileSync('C:/Users/sober/AppData/Roaming/npm/node_modules/opencode-ai/bin/opencode.exe');
const s = buf.toString('latin1');

// 1) What's around S6/I8/P8 (the Identifier functions)? Dump a wide window before I8.
const i8 = s.indexOf('function I8(', 102500000);
console.log('I8 @', i8);
console.log(s.slice(i8 - 3000, i8 + 200).replace(/[^\x20-\x7e\n]/g, '.'));