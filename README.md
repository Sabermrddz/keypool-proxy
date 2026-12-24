# OpenCode inference proxy

A small Node.js proxy that accepts OpenAI-compatible chat requests and sends
them directly to the OpenCode inference API. It does not start or require the
OpenCode CLI or a local OpenCode server.

```text
Harness ── OpenAI-compatible HTTP ──> this proxy ── authenticated API request ──> OpenCode inference
```

The proxy uses the Console API key you provide. It does not imitate the
OpenCode client or add OpenCode client/session identity headers. OpenCode
documents direct inference for paid models and OpenCode Go; free-tier chat
models are restricted to requests made from OpenCode and return HTTP 403 from
other clients. [Inference API documentation](https://opencode.ai/docs/console/api/inference)

## Run

1. Copy `.env.example` to `.env`.
2. Set `OPENCODE_API_KEY` to a Console API key authorized for direct inference.
3. Set `DEFAULT_MODEL` to a paid or Go model available to that key. Check
   `/v1/models` for the account’s available model IDs.
4. Start the proxy:

   ```powershell
   npm start
   ```

5. In Harness, configure an OpenAI-compatible provider:

   - Base URL: `http://127.0.0.1:8787/v1`
   - Model: a model ID returned by `/v1/models`
   - API key: leave blank unless `PROXY_API_KEY` is configured

There is no `opencode serve` command to run.

## Configuration

Environment variables override `config.json`; `.env` is loaded automatically.

| Setting | Default | Purpose |
|---|---|---|
| `HOST` / `PORT` | `127.0.0.1` / `8787` | Proxy listener |
| `OPENCODE_API_KEY` | empty | Console API key for upstream inference |
| `OPENCODE_INFERENCE_URL` | `https://opencode.ai/inference/openai/v1/chat/completions` | Chat Completions endpoint |
| `OPENCODE_MODELS_URL` | `https://opencode.ai/inference/v1/models` | Upstream model list endpoint |
| `DEFAULT_MODEL` | empty | Used when Harness omits `model` |
| `OPENCODE_TIMEOUT_MS` | `180000` | Upstream request timeout |
| `PROXY_API_KEY` | empty | Optional Bearer key required from Harness |
| `LOG_FILE` | empty | Optional log file, relative to this project |

The proxy passes the OpenAI-compatible request and the upstream status/body
through to Harness. Real authentication, quota, and rate-limit responses from
OpenCode are preserved. The proxy does not manufacture quota responses or
retry by changing its client identity.

## Endpoints

| Route | Purpose |
|---|---|
| `GET /health` | Proxy liveness |
| `GET /status` | Non-secret effective configuration and counters |
| `GET /v1/models` | Model list returned by OpenCode inference |
| `POST /v1/chat/completions` | OpenAI-compatible chat request |

Keep `HOST=127.0.0.1` when Harness runs on the same machine. If you bind the
proxy to a network interface, set `PROXY_API_KEY` and require Harness to send
it as a Bearer token.
