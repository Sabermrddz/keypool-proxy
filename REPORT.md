# Proxy flow and troubleshooting

This project is a direct OpenAI-compatible proxy for OpenCode inference. It
does not launch OpenCode or call a local OpenCode server.

```text
Harness ── OpenAI-compatible API ──> keypool-proxy ── Console API key ──> OpenCode inference
```

The proxy forwards chat requests and the upstream response status and body.
It does not reproduce OpenCode client identity headers or replace upstream
quota and authentication errors.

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
