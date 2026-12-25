keypool-proxy - "bat version"
=============================

A self-contained, double-clickable copy of the keypool-proxy project.
No npm install needed - it uses only Node.js built-ins (the src folder
is a verbatim copy of the project's proven code).

HOW TO USE
----------
1. Right-click config.bat -> Edit (Notepad).
   Paste your OpenCode API key (starts with "oc_sk_") into the
   OPENCODE_API_KEY line.  The key is REQUIRED: a live test on
   2026-12-25 proved the opencode gateway answers keyless requests
   with HTTP 429 "FreeUsageLimitError" even when the request shape is
   a perfect OpenCode-CLI shape.  The session id does NOT need to come
   from your CLI: the proxy mints its own OpenCode-format session ids
   locally (verified against the real opencode database and accepted
   by the gateway).

2. Double-click start.bat.  A window opens and stays open while the
   proxy runs.  It prints the address it listens on.

3. Point any OpenAI-compatible client at:
       http://127.0.0.1:8787/v1
   (model: deepseek-v4.1-flash-free, or any free model from /v1/models)

4. Stop the proxy with Ctrl+C in its window, or just close the window.

WHAT YOU CAN EDIT IN config.bat
-------------------------------
  OPENCODE_API_KEY     your key (required)
  OPENCODE_API_KEYS    optional extra keys (comma separated) for quota
                       failover: when one account hits its free limit, the
                       proxy cools it down and rotates to the next key
  HOST / PORT          where the local server listens
  DEFAULT_MODEL        model used when the client names none
  SESSION_MINT         leave unset for the default: session ids are
                       minted locally in OpenCode's exact format
  SESSION_IDS          optional pinned session ids (comma separated;
                       win over minting)
  FALLBACK_SESSION_ID  LEGACY mode only (SESSION_MINT=false): used if
                       the automatic session scan finds nothing
  PROXY_API_KEY        optional password YOUR clients must send;
                       empty = no password

NOTES
-----
- The opencode free tier allows ~1 concurrent generation per account,
  so the proxy queues requests and runs them one at a time.
- Requires Node.js on PATH (nodejs.org).  No other dependencies.
- src/ and tools/body-logger.js are copies of the main project's files -
  if you change the main project later, re-copy them here to pick up fixes.
- Everything in this folder can be deleted safely; the main project
  in the parent folder is untouched.
