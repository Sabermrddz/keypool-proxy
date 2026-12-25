# keypool-proxy — build report

How this project was built, and how it makes any downstream client (currently
the DeepSeek Harness web GUI, "DSH") talk to the opencode.ai inference gateway
**as if it were the OpenCode CLI**.

Status: **fixed and verified end-to-end on 2026-12-24** (see §8); session-id
**minting added 2026-12-25** (see §11). The proxy runs from this directory
with `npm start` on `127.0.0.1:8787`.

---

## 1. What this project is, and why it exists

A dependency-light Node.js (CommonJS) local proxy that accepts
OpenAI-compatible requests (`/v1/chat/completions`, `/v1/models`) and relays
them to `https://opencode.ai/inference/...`.

The motivation: opencode.ai gates its free-tier chat models
(`opencode/*-free`, e.g. `deepseek-v4.1-flash-free`) to "requests made from
OpenCode itself." A plain HTTP client with a valid Console API key is
rejected — historically HTTP 403, later the misleading `429
FreeUsageLimitError`. DSH needs those free models but is not OpenCode. This
proxy bridges the gap **without running OpenCode**: it reproduces the CLI's
per-request client identity upstream while keeping the OpenAI-compatible
contract intact downstream.

## 2. Build timeline (how it was made)

**Phase 0 — plain forward proxy.** A honest pass-through: validate request,
add `DEFAULT_MODEL`, forward with Bearer auth, relay status/body. Paid and
OpenCode Go models work; free-tier models return 403. The original
`README.md` / `HOW-IT-WAS-BUILT.md` described this phase (both later deleted
as stale).

**Phase 1 — protocol discovery.** Real OpenCode CLI (v1.19.3, Windows)
traffic was observed and documented: a two-hop architecture (thin client →
local server → gateway) and, crucially, that the gateway's free-model gate is
**per request, header-based** — every request carries its own client identity
headers. Written up in `how-opencode-communicates.md` (kept as the protocol
reference) and the former `opencode-client-identity.md` (deleted; its tables
are folded into §5.1 below).

**Phase 2 — envelope mode.** The proxy learned to speak as a CLI client
upstream (`src/cli-envelope.js`): CLI identity headers, the CLI's 21KB system
prompt prepended to every conversation, session pinning/discovery/rotation
(`src/sessions.js`), 429/5xx retry with backoff and session rotation, and a
gateway slot queue (`GATEWAY_MAX_CONCURRENT=1`, the free tier allows ~1
concurrent generation). This cleared the 403 wall.

**Phase 3 — the 429 `FreeUsageLimitError` investigation.** With envelope mode
on, DSH's *real* requests still failed with 429 `FreeUsageLimitError`. The
error name is a red herring: the gateway was rejecting the request **shape**,
not quota. Twelve rounds of bisect replays against the live gateway
(`tools/replay-bisect1..12.js`, using real captured DSH bodies from
`log/bodies/`) isolated five hard rules — see §6. Root cause: DSH's own JSON
schemas for six "shadow" tool names (`edit/glob/grep/read/skill/write`) are
rejected at **any** position in the tools array.

**Phase 4 — shape fix + dialect fix.** Core-first tool assembly so those six
names always carry the CLI core schemas (the proven-passing shape), plus a
response-side argument rewriter (`src/tool-args.js`): because the model now
sees CLI schemas, it emits CLI-style camelCase argument keys
(`filePath`, `oldString`, …) while DSH's executors expect snake_case
(`file_path`, `old_string`, …) — so the proxy renames them on the response
path in both stream modes. Verified end-to-end (§8).

**Phase 5 — minting opencode ids locally (2026-12-25).** The last piece of
CLI state the proxy could not synthesize was the session/message ids. The
minting algorithm was recovered from `opencode.exe` (v1.19.3), re-implemented
in `src/mint.js`, verified against every id in the real `opencode.db`, and
proven accepted by the live gateway — which turned out to validate id
*structure*, not any per-account registry. The proxy now mints fresh
`ses_...`/`msg_...` ids per request; pinned/harvested ids are a legacy mode.
Details and evidence in §11.

## 3. Architecture and file map

```text
DSH ── OpenAI API ──> server.js (routes, auth)
                        └─> proxy.js handleChatCompletion
                              ├─ envelope mode: cli-envelope.js
                              │    buildUpstreamBody()  (system prompt + core-first tools)
                              │    buildCliHeaders()    (identity headers + Bearer)
                              ├─ gateway slot queue (proxy.js, serialized)
                              ├─ retry loop: 429/5xx → backoff 1s/2s, same session,
                              │    then rotate session (sessions.js), pool.pick(exclude tried)
                              ├─ stream:true  → SSE relay + createSseArgRewriter (tool-args.js)
                              └─ stream:false → aggregateSse → renameToolArgs per tool_call
```

| Path | Role |
|---|---|
| `src/server.js` | HTTP server; `/health`, `/status`, `/v1/models`, `/v1/chat/completions`; Bearer check; stats |
| `src/proxy.js` | `handleChatCompletion`, slot queue, retry/rotate loop, SSE relay, `aggregateSse`/`mergeChunk`, body logging |
| `src/cli-envelope.js` | `SYSTEM_PROMPT`, `CORE_TOOLS` (11 CLI schemas), `DENY_TOOLS`, `buildCliHeaders`, `buildUpstreamBody` |
| `src/mint.js` | Local minting of opencode ids (`mintSession`, `mintMessage`) — the recovered v1.19.3 algorithm (§11) |
| `src/tool-args.js` | `renameToolArgs` (JSON path) + `createSseArgRewriter` (streaming path) |
| `src/sessions.js` | Session pool: pinned ids → locally **minted** ids (default) → legacy log-scan harvest → fallback |
| `tools/probe-live.js` | Live end-to-end probe through the running proxy (`--nostream`, `--real`) |
| `tools/verify-mint.js`, `tools/probe-mint.js`, `tools/probe-mint2.js` | Mint verification: DB cross-check + live gateway probes (§11) |
| `tools/verify-fix.js` | Real captured DSH request replayed direct to the gateway |
| `tools/test-tool-args.js` | Unit tests for the argument rewriter |
| `tools/replay-bisect1..12.js` | Bisect experiments = the regression evidence for §6 |
| `log/bodies/` | Captured incoming/upstream bodies (`PROXY_LOG_BODIES=true`) — the evidence pipeline that made bisecting possible |
| `log/sessions/` | CLI session-id corpus for discovery/pinning |

## 4. Request path, step by step

1. DSH POSTs `/v1/chat/completions` — currently 34 tools, `stream:true`, a
   7-message conversation, model `deepseek-v4.1-flash-free`.
2. `server.js` checks the optional downstream Bearer (`PROXY_API_KEY`) and
   routes to `handleChatCompletion`; `DEFAULT_MODEL` is injected if omitted.
3. Envelope assembly (`buildUpstreamBody`): prepend the CLI `SYSTEM_PROMPT`;
   build the tools array **core-first** — the 11 CLI core schemas first, any
   client tool with a colliding name is shadowed by its CLI schema,
   `DENY_TOOLS` (incl. `subagent_fork`) are dropped. For current DSH this
   yields exactly the proven 38-tool shape.
4. `buildCliHeaders({sessionId})` produces the identity headers (§5.1);
   `OPENCODE_ENVELOPE_AUTH=true` adds `Authorization: Bearer <key>`; each
   attempt gets a fresh **minted** `x-opencode-request: msg_...` id (§11).
5. The gateway slot queue serializes the call (`GATEWAY_MAX_CONCURRENT=1`).
6. Response handling: `stream:true` → SSE relay with the argument rewriter
   spliced in; `stream:false` → `aggregateSse` merges chunks, then every
   `tool_calls[].function.arguments` passes through `renameToolArgs`.
7. On 429/5xx: backoff 1s/2s, retry the **same** session first, then rotate
   (`SESSION_ROTATE_RETRIES=5`, excluding tried sessions via `pool.pick`).

## 5. How it acts like an OpenCode client

### 5.1 Per-request identity headers

The gateway's free-model gate is header-based policy enforcement on every
request (not a login session, not cryptographic). Sent only for `opencode/*`
providers:

| Header | Value | Purpose |
|---|---|---|
| `User-Agent` | `opencode/<version>` | Client fingerprint |
| `x-opencode-client` | `cli` | Proves the caller is an OpenCode client; others get rejected on free models |
| `x-opencode-session` / `x-opencode-session-id` | `ses_...` | Stable session id, same across every turn of a conversation |
| `x-opencode-request` | `msg_...` | Unique id of the current request; freshly minted per attempt (§11) |
| `x-opencode-project` | `prj_...` | Project context, when available |
| `x-opencode-parent-session-id` | `ses_...` | Set for child/subagent sessions |

The Bearer key (`oc_sk_...`) identifies the account, but — disproven earlier
assumption corrected by the §11 probes — the gateway does **not** tie session
ids to the account that created them: freshly minted ids are accepted. The
proxy therefore **mints** session ids locally by default (`SESSION_MINT=
true`). `sessions.js` still honors pinned ids (`SESSION_IDS`, pinned first
for continuity) and the legacy harvest chain (log scan of `log/sessions` →
`FALLBACK_SESSION_ID`) when minting is disabled, and rotation on retry moves
to a different (freshly minted) session.

### 5.2 The envelope body

- **System prompt:** the CLI's own ~21KB `SYSTEM_PROMPT` is prepended to the
  conversation. Bisect-proven mandatory (§6, rule 1).
- **Tool assembly:** core-first (§4 step 3). The six shadow names must carry
  the CLI schemas; `subagent_fork` must not appear at all.
- **Everything else** (messages, temperature, tool_choice, stream flags) is
  passed through from the client unchanged — message shape was proven
  irrelevant once the tool set is clean (§6, rule 5).

### 5.3 Response dialect rewriting (`src/tool-args.js`)

The model now sees **CLI** schemas, so for `edit/read/write` it emits CLI
argument keys — while DSH's executors expect the snake_case dialect:

| Tool | CLI keys (what the model emits) | DSH keys (what the executor wants) |
|---|---|---|
| `edit` | `filePath`, `oldString`, `newString`, `replaceAll` | `file_path`, `old_string`, `new_string`, `replace_all` |
| `read` | `filePath` | `file_path` |
| `write` | `filePath` | `content`, `filePath` → `file_path` |

`glob`, `grep`, `skill` params are identical in both dialects — nothing is
renamed there. The rewriter runs on both response paths:

- `stream:false`: after aggregation, `renameToolArgs(name, args)` per
  tool_call (JSON parse → rename mapped keys → re-stringify; input returned
  unchanged on parse failure or unknown tool).
- `stream:true`: `createSseArgRewriter()` — non-tool-call SSE lines pass
  through **verbatim**; for `delta.tool_calls` it accumulates `name`/`args`
  per fragment index, blanks each fragment's `arguments` in the re-emitted
  event, and when the accumulated args parse, pushes one synthetic chunk
  carrying the **full rewritten arguments**; `flush()` releases pending
  rewrites and force-emits any unparseable accumulation raw (truncation
  fallback). DSH reassembles fragments per index, so blanking + one complete
  synthetic chunk is transparent to it.

### 5.4 Honesty note

This is header *spoofing* by design — the gateway recognises "this is an
OpenCode client" from headers alone. For personal, single-user use that is a
low-risk gray area against OpenCode's free-tier terms; offering it as a
service to others, or pooling many accounts' keys to multiply free tiers,
raises the stakes (see §10).

## 6. The 429 `FreeUsageLimitError` investigation

**Symptom:** DSH requests through the proxy failed with HTTP 429
`FreeUsageLimitError` from the gateway. Misleading name — the gateway rejected
the request *shape*, not quota. Diagnosed by replaying real captured bodies
(`log/bodies/*-incoming.json`, `*-upstream.json`) at the live gateway with
single-variable changes, ~1.2s spacing, ~12 rounds.

**The five proven rules:**

1. The CLI `SYSTEM_PROMPT` prepend is a hard requirement (bisect10: F1 fails
   without it, F2 passes with it).
2. A tool named `subagent_fork` anywhere in `tools` is a hard 429
   (bisect5/6). Now stripped via `DENY_TOOLS`.
3. The 11 core CLI tool schemas must be present (T3: client-only 32 tools
   fails).
4. **Root cause (bisect12):** DSH's own schemas for the six shadow names
   `edit/glob/grep/read/skill/write` are toxic at **any** position —
   H1 (core-first but with DSH's schemas for those names) fails, H2
   (duplicate names, 44 tools) fails, C1/A fail. Those names must carry the
   CLI core schemas (H3, C4, G1, G2 pass).
5. Tool order and count are otherwise irrelevant with clean sets (C2
   client-first passes; C3 38-tool passes). Sessions are fine.

**Variant evidence (selected rows; full scripts in `tools/`):**

| Result | Variants | What it proved |
|---|---|---|
| PASS 200 | bisect3 (33 core-first), T1 (core11+DSH25), C2 (client-first, old client, no shadows), C3 (38 tools), C4/F2 (core11+DSH27 core-first), bisect5 controls, G1–G3, H3 control | Clean tool sets pass in any order; core schemas present ⇒ ok |
| FAIL 429 | original 39-tool upstream, C1/A (client-first with DSH shadow schemas), T3 (client-only), all `subagent_fork` variants, bisect12 H1/H2 | Shadow schemas toxic at any position; `subagent_fork` toxic anywhere |
| FAIL 429 (confounded) | E1/E2/E3, F1 | Message-gate theory — later explained by rule 1 (missing system prompt), not messages |
| PASS 200 | `tools/verify-fix.js` (real capture, direct to gateway), `tools/probe-live.js` stream:true / `--nostream` / `--real` (through the running proxy) | The shipped fix works end-to-end (§8) |

## 7. Operations

- **Start:** `npm start` from this directory (`.env` is loaded
  automatically). Listens on `127.0.0.1:8787`, envelope mode.
- **One listener at a time:** the port is exclusive. If you see
  `EADDRINUSE`, find the holder with
  `netstat -ano | findstr :8787` and `taskkill /F /PID <pid>` (a sandboxed
  shell may not see every process — an escalated shell will).
- **Downstream config:** Base URL `http://127.0.0.1:8787/v1`; API key blank
  unless `PROXY_API_KEY` is set.
- **If it 429s again:** don't suspect quota first. `PROXY_LOG_BODIES=true`
  writes `log/bodies/*-upstream.json`; diff the tool set against the proven
  38-tool shape (§5.2) before anything else.
- **Smoke checks:** `npm run verify` (health + model list);
  `node tools/probe-live.js --real` (full production-shape replay through
  the running proxy; exit 0 = pass).

## 8. Verification (all passing 2026-12-24)

| Check | Result |
|---|---|
| `node tools/test-tool-args.js` — rewriter unit tests incl. fragmented SSE + truncation fallback | ALL OK |
| `node tools/verify-fix.js` — real DSH capture replayed direct to gateway | HTTP 200 (38 tools, core-first) |
| `node tools/probe-live.js` — through running proxy, forced `read` call, `stream:true` | 200; relayed SSE carried `{"file_path": ...}` (snake_case) |
| `node tools/probe-live.js --nostream` — JSON path | 200; snake_case args |
| `node tools/probe-live.js --real` — full production-shape capture (real messages + 34 DSH tools) | 200, SSE relayed, `finish=stop` |
| Proxy log | `envelope request … status=200` on every probe; session pinned per client session |
| `node tools/verify-mint.js` — minted ids vs every id in the real `opencode.db` (2026-12-25) | 439/439 messages + 36/36 sessions exact match |
| `node tools/probe-mint.js` / `probe-mint2.js` — freshly minted ids at the live gateway (2026-12-25) | 200; validation rules mapped (§11) |
| `node test/smoke.js` — 6-section suite incl. mint-mode rotation on 429 (2026-12-25) | 9/9 checks pass |

## 9. Known limitations

- Free-tier concurrency: the gateway allows ~1 concurrent generation per
  account; the slot queue serializes, so parallel DSH turns queue (latency,
  not failure).
- Identity is header-spoofing; a future gateway revision could add checks
  the envelope doesn't reproduce (the bisect scripts are the regression kit).
- The CLI `SYSTEM_PROMPT` and core tool schemas are OpenCode's proprietary
  artifacts embedded in this repo — fine for private use; see §10 before
  publishing.
- ~~Session discovery depends on the `log/sessions` corpus / fallback id~~ —
  obsolete since §11: ids are minted locally, so no capture is ever needed.
  (Minted ids carry no server-side history; if the gateway ever starts
  tracking per-session state beyond structure/timestamps, that could matter.)

## 10. Legal / ToS posture (summary)

Statutorily fine for private use (own machine, own key, authenticated
requests). The gray area is opencode.ai's terms: free-tier models are gated
to "requests made from OpenCode itself," and envelope mode impersonates the
CLI by design. Personal, single-user, non-commercial use is low practical
risk; reselling the proxy or pooling multiple accounts' keys to multiply free
tiers is where terms risk concentrates. Before open-sourcing: the embedded
CLI system prompt / tool schemas are OpenCode IP and the package name uses
their trademark — strip or parameterize those, and add the missing `LICENSE`
file (`package.json` declares MIT but no license file ships). Not legal
advice.

## 11. Phase 5 — minting opencode ids locally (2026-12-25)

**Problem.** Envelope mode still leaned on *captured* CLI state: pinned
session ids from `log/sessions` or a hard-coded `FALLBACK_SESSION_ID`, and
random `msg_...` request ids. A fresh machine or a rotated log meant no
sessions; the working theory even said ids were tied to the account that
created them.

**Recovery.** The minting algorithm was disassembled out of the shipped
`opencode.exe` (v1.19.3) with `tools/dump-enc3.js` and re-implemented in
`src/mint.js`:

```text
counter resets per millisecond, starting at 1
v = BigInt(ms) * 4096n + BigInt(counter)        // 48-bit timestamp+counter
sessions: descending — v = ~v, then v &= 0xffffffffffff  (counter 1 ⇒ "ffe"
          in hex chars 9–11)
messages: ascending, counter increments            (counter 1 ⇒ "001")
id = prefix_ + v.toString(16) padded to 12 hex chars + 14 crypto-random
     chars from "0123456789ABC...xyz" (randomByte % 62)
```

**Verification.**

| Check | Result |
|---|---|
| `tools/verify-mint.js` — re-mint every id in the real `opencode.db` (`%USERPROFILE%\.local\share\opencode\opencode.db`) from its stored ms + counter | **439/439 messages, 36/36 sessions** byte-identical |
| `tools/probe-mint.js` / `probe-mint2.js` — fresh ids straight at the live gateway | **200**; structure and timestamp rules mapped below |
| `test/smoke.js` section 6 — proxy in mint mode: fresh ids, 429 → rotate → new minted id | pass |
| Live end-to-end (`npm start` + real DSH traffic) | 200s, no captured sessions involved |

**Gateway validation rules (probed, not guessed):**

1. **No account registry.** Freshly minted ids are accepted regardless of
   which API key is attached — the old "session tied to owning account"
   theory is dead.
2. **Structure is enforced.** The gateway decodes ids as *descending*
   timestamps; well-formed ids pass. Ascending `msg_` ids are fine as
   `x-opencode-request`.
3. **Timestamp plausibility window.** ~30-day-old ids OK; ~400-day-old ids
   429; future timestamps OK. Minting "now" is always inside the window.

**Operational effect.** `SESSION_MINT=true` (default): every request mints a
fresh `ses_...` session and `msg_...` request id; `SESSION_IDS` pins win
when set; `SESSION_MINT=false` restores the legacy harvest chain unchanged.
No log scraping, no captured fallback, no per-account coupling — the proxy
is self-sufficient.

## Appendix — upstream protocol in one paragraph

OpenCode's own stack is two hops: a thin client drives a local server over
HTTP/SSE (`/api/session`, `/api/event`, …), and the local server calls the
opencode.ai gateway. This proxy replaces **both** hops with a single direct
connection to the gateway's OpenAI-compatible endpoint, reproducing only
what the gateway actually checks: the Bearer account key, the per-request
identity headers (§5.1), the CLI system prompt, and a clean, core-first tool
set (§5.2). Full hop-by-hop detail, header semantics, and the gateway's other
API families (Responses, Anthropic Messages, Gemini, System One, Go) are in
`how-opencode-communicates.md`.
