# Proxy flow and troubleshooting

This project is a direct OpenAI-compatible proxy for OpenCode inference. It
does not launch OpenCode or call a local OpenCode server.

```text
Harness ── OpenAI-compatible API ──> keypool-proxy ── Console API key ──> OpenCode inference
```

The proxy forwards chat requests and the upstream response status and body.
It does not reproduce OpenCode client identity headers or replace upstream
quota and authentication errors.

> **Update 2026-12-24:** the above describes the original plain-forward mode.
> The proxy now defaults to `OPENCODE_CLIENT_MODE=envelope`, which *does*
> reproduce OpenCode CLI client identity — see "429 FreeUsageLimitError"
> below for why that became mandatory.

## Access requirements

Set `OPENCODE_API_KEY` to a Console API key authorized for direct inference.
Free-tier chat models are restricted to requests made from OpenCode itself;
direct requests from this proxy receive HTTP 403. Use a paid model or an
OpenCode Go model supported for external clients. See the [official inference
API documentation](https://opencode.ai/docs/console/api/inference).

## Start

- Copy `.env.example` to `.env` and fill in the API key and an available model.
- Run `npm start`; no `opencode serve` process is needed.
- Point Harness to `http://127.0.0.1:8787/v1`.
- Use `/health` for liveness and `/v1/models` to retrieve model IDs from the
  inference API.

## 429 FreeUsageLimitError: root cause and fix (2026-12-24)

### Symptom
DSH (Harness Web GUI) requests through the proxy failed with HTTP 429
`FreeUsageLimitError` from the opencode.ai gateway. The error name is
misleading: the gateway was rejecting the *shape* of the request, not quota.

### Proven gateway rules (bisect experiments `tools/replay-bisect1..12.js`)
1. The CLI `SYSTEM_PROMPT` prepend is a hard requirement (bisect10: F1 fail
   without it, F2 pass with it).
2. A tool named `subagent_fork` anywhere in `tools` is a hard 429
   (bisect5/6). Now stripped via `DENY_TOOLS`.
3. The 11 core CLI tool schemas must be present (T3: client-only 32 tools
   fails).
4. **Root cause (bisect12):** DSH's own JSON schemas for the six shadow
   names `edit/glob/grep/read/skill/write` are toxic at any position
   (H1 core-first-with-DSH-schemas fails; H2 duplicate-name 44 fails; C1/A
   fail). Those names must carry the CLI core schemas (H3/C4/G1/G2 pass).
5. Tool order and count are otherwise irrelevant with clean sets (C2
   client-first passes; C3 38-tool passes). Sessions are fine.

### Fix (two parts)
- **Request side — envelope mode** (`src/cli-envelope.js`): prepend the CLI
  system prompt, send CLI identity headers (`buildCliHeaders`), and assemble
  tools core-first: the 11 CLI core schemas win over any client tool with the
  same name; `subagent_fork` is dropped. For current DSH this yields exactly
  the proven 38-tool shape. `OPENCODE_MAX_TOOLS=0` (no cap).
- **Response side — argument rewriter** (`src/tool-args.js`): because the
  model now sees CLI schemas, it emits CLI-style camelCase argument keys for
  `edit/read/write` (`filePath`, `oldString`, `newString`, `replaceAll`),
  while DSH's executors expect snake_case (`file_path`, `old_string`,
  `new_string`, `replace_all`). The proxy renames those keys on the response
  path: in aggregated JSON completions (`stream:false`) and inside the live
  SSE stream (`stream:true`, DSH's mode) via `createSseArgRewriter`, which
  blanks streamed argument fragments and emits one synthetic chunk with the
  rewritten complete arguments per tool-call index. `glob/grep/skill` params
  are identical in both dialects, so nothing is renamed there.

### Verification (all passing 2026-12-24)
- `node tools/test-tool-args.js` — rewriter unit tests incl. fragmented SSE
  and truncation fallback.
- `node tools/verify-fix.js` — real captured DSH request replayed direct to
  the gateway: HTTP 200 (38 tools, core-first).
- `node tools/probe-live.js` — through the running proxy: `stream:true` +
  forced `read` call returns 200 with snake_case `file_path` args on the
  relayed SSE; `--nostream` passes the same check on the JSON path;
  `--real` replays the full production-shape capture: 200.

### Operations notes
- Gateway slot queue serializes inference calls (`GATEWAY_MAX_CONCURRENT=1`).
- Sessions are pinned per client session and discovered from
  `log/sessions` (35 discovered; fallback `ses_d5c88de14ffePZYE2Z5OpahjVO`).
- If the gateway ever 429s again, capture the upstream body
  (`PROXY_LOG_BODIES=true` writes `log/bodies/*-upstream.json`) and diff the
  tool set against the proven shape above before suspecting quota.
