# How this proxy works

This project runs as a standalone Node.js process. It accepts OpenAI-style
requests from Harness and forwards them directly to OpenCode's documented
inference endpoint with the Console API key configured in `.env`.

## Request path

1. Harness posts an OpenAI-compatible chat request to `/v1/chat/completions`.
2. The proxy validates the JSON request and adds `DEFAULT_MODEL` if Harness
   omitted the model.
3. It sends the request to `OPENCODE_INFERENCE_URL` with ordinary Bearer API
   authentication.
4. It relays the upstream HTTP status and response body, including real quota
   and authentication failures.

The proxy does not use OpenCode's local session API, run agent tools, or add
OpenCode CLI identity/session headers. Direct inference is available for
models authorized for external clients. Free-tier chat models require the
OpenCode client and are expected to return HTTP 403 when called directly.

## Configuration

- `OPENCODE_API_KEY` is the Console API key for upstream inference.
- `OPENCODE_INFERENCE_URL` selects the Chat Completions endpoint.
- `OPENCODE_MODELS_URL` selects the upstream model-list endpoint.
- `DEFAULT_MODEL` is used when Harness omits `model`.
- `PROXY_API_KEY` optionally protects this local proxy from other clients.

The adapter's own listener defaults to `127.0.0.1:8787`. OpenCode does not
need to be installed or running for the proxy to start.
