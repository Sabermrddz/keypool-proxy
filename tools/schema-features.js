// Offline schema-feature comparison: suspect DSH tools (idx 22-27) vs good ones.
const fs = require('fs');
const cap = JSON.parse(fs.readFileSync('log/bodies/1798147237493-2-upstream.json', 'utf8'));
const body = typeof cap.body === 'string' ? JSON.parse(cap.body) : cap.body;
const dsh = body.tools.slice(11);
const suspects = dsh.slice(22);
const good = dsh.slice(0, 22);
const KEYS = ['enum', 'oneOf', 'anyOf', 'allOf', '$ref', 'patternProperties', 'additionalProperties', 'const', 'not', 'prefixItems', 'contains', 'dependentSchemas', 'if', 'then', 'else', 'format', 'default', 'examples', 'minimum', 'maximum', 'minItems', 'maxItems', 'uniqueItems', 'pattern', 'minLength', 'maxLength'];
function feats(t) {
  const s = JSON.stringify(t.function.parameters || {});
  return KEYS.filter((k) => s.includes('"' + k + '"'));
}
console.log('SUSPECTS (idx 22-27):');
for (const t of suspects) console.log(' ', t.function.name, '->', feats(t).join(',') || '(plain)');
console.log('\nGOOD (idx 0-21), feature sets:');
const seen = new Set();
for (const t of good) {
  const f = feats(t).join(',');
  if (!seen.has(f)) { seen.add(f); console.log(' ', t.function.name, '->', f || '(plain)'); }
}
console.log('\nschema sizes:');
for (const t of suspects) console.log(' ', t.function.name, JSON.stringify(t).length, 'bytes');
