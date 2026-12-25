'use strict';
const crypto = require('crypto');

// ---------------------------------------------------------------------------
// Deterministic id minting — exact replica of opencode's Identifier.
//
// Reverse-engineered from opencode.exe v1.19.3 (three identical copies of the
// encoder found in the bun-compiled binary) and verified against every real
// id in ~/.local/share/opencode/opencode.db (439 msg + 36 ses rows, Dec 2026;
// tools/verify-mint.js: 100% field match within 0-2ms issuance skew):
//
//   id = prefix + "_" + hex12 + base62_14
//
//   hex12   = low 48 bits of (BigInt(Date.now()) * 4096n + BigInt(counter))
//             as 12 lowercase hex chars, i.e. ((ms mod 2^36) << 12) | counter
//   counter = per-process, per-millisecond sequence starting at 1
//             (resets to 0 whenever Date.now() advances)
//   base62  = 14 chars, each = crypto random byte % 62 over
//             "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
//
//   descending (sessions): the 64-bit value is bitwise-NOTed first, so the
//   low 48 bits become ((2^36-1 - ms mod 2^36) << 12) | (4095 - counter).
//   Real session ids therefore end their hex field with "ffe" (counter=1);
//   real message ids start with "001" (ascending, counter=1).
//
// The 36-bit time field is ms mod 2^36 (wraps every ~21.7 years); opencode's
// own timestamp() recovers it the same way. Uniqueness: 36-bit time x 12-bit
// counter x ~84 random bits — collisions are not a practical concern.
//
// Prefix map (opencode Identifier.d5 / lI):
//   job, evt, ses, msg, per, que, prt, pty, tool, wrk
// ---------------------------------------------------------------------------

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const PREFIXES = {
  job: 'job', event: 'evt', session: 'ses', message: 'msg',
  permission: 'per', question: 'que', part: 'prt', pty: 'pty',
  tool: 'tool', workspace: 'wrk',
};
const MASK48 = (1n << 48n) - 1n;

let lastMs = 0;
let counter = 0;

function randomBase62(n) {
  const bytes = crypto.randomBytes(n);
  let s = '';
  for (let i = 0; i < n; i++) s += ALPHABET[bytes[i] % 62];
  return s;
}

// Mint one id. kind: 'session' | 'message' | any prefix name from PREFIXES.
// descending=true replicates Identifier.descending (sessions).
function mintId(kind, descending) {
  const prefix = PREFIXES[kind] || String(kind);
  const now = Date.now();
  if (now !== lastMs) { lastMs = now; counter = 0; }
  counter += 1;
  let v = BigInt(now) * 4096n + BigInt(counter);
  if (descending) v = ~v;
  v &= MASK48;
  const hex = v.toString(16).padStart(12, '0');
  return prefix + '_' + hex + randomBase62(14);
}

const mintSession = () => mintId('session', true);
const mintMessage = () => mintId('message', false);

// Recover the issuance time (ms mod 2^36) the same way opencode does:
// timestamp(id) = BigInt('0x' + hex12) / 4096n. Wrap epoch is not recoverable.
function idTimeMs(id) {
  const u = String(id).indexOf('_');
  if (u < 0) return null;
  const hex = String(id).slice(u + 1, u + 13);
  if (!/^[0-9a-f]{12}$/.test(hex)) return null;
  return Number(BigInt('0x' + hex) / 4096n);
}

module.exports = { mintId, mintSession, mintMessage, idTimeMs, PREFIXES };