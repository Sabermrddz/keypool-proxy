# How the OpenCode server identifies the OpenCode client

The gate for free-tier models (`opencode/*-free`) is **per request**, not a one-time handshake. Every request from the client carries its own identity, so the server can tell OpenCode apart from any other harness even across many turns, parallel calls, and subagents.

## 1. Credential

`Authorization: Bearer oc_sk_...`

- Stored in `~/.local/share/opencode/auth.json` under the `opencode` entry.
- Created by `/connect` in the TUI (or `OPENCODE_API_KEY`).
- Ties requests to the user's Console account and scopes free-model access.

## 2. Client headers (sent only for `opencode/*` providers)

| Header | Value | Purpose |
| --- | --- | --- |
| `User-Agent` | `opencode/<version>` | Client fingerprint |
| `x-opencode-client` | `cli` (default), `acp`, etc. from `OPENCODE_CLIENT` | Proves the caller is an OpenCode client; other harnesses get HTTP 403 on free models |
| `x-opencode-session` | `ses_...` | Stable session ID, same across every turn |
| `x-opencode-session-id` | `ses_...` | Always sent session identifier |
| `x-opencode-request` | `msg_...` | Unique ID of the current user message/request |
| `x-opencode-project` | project ID | Project context, when available |
| `x-opencode-parent-session-id` | `ses_...` | Set for child/subagent sessions |

Example request:

```http
POST /inference/openai/v1/chat/completions
Authorization: Bearer oc_sk_...
User-Agent: opencode/2.x.x
x-opencode-client: cli
x-opencode-session: ses_abc123
x-opencode-session-id: ses_abc123
x-opencode-request: msg_xyz789
x-opencode-project: prj_...
```

## 3. How multi-request identity holds together

- Each follow-up turn re-sends the full conversation history plus the **same** `x-opencode-session` and token, but a **new** `x-opencode-request`.
- The server matches the token to the account and the session header to the conversation, which allows session affinity, prompt-cache reuse, and consistent free-tier policy enforcement.
- Subagent requests add `x-opencode-parent-session-id`, so the whole request tree traces back to the same OpenCode session.
- Because identity is embedded in every request, no stateful login session is needed: missing/forged client headers or a non-OpenCode harness yields `403` on free-tier chat models even with a valid Console API key.
