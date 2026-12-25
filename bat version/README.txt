keypool-proxy - "bat version" (public via ngrok)
=================================================

A double-clickable copy of the keypool-proxy project that ALWAYS runs
with a public ngrok tunnel.  No npm install needed - it uses only
Node.js built-ins (the src folder is a verbatim copy of the main
project's code, kept in sync - currently v5.2.0).

HOW TO USE
----------
1. (One-time, already done on this machine) ngrok needs its free
   authtoken once; it is stored in %LOCALAPPDATA%\ngrok\ngrok.yml.
   ngrok.exe must exist in "bin" - this folder or the main repo's
   bin folder (the main repo's is used automatically).

2. (Optional) Right-click config.bat -> Edit (Notepad).  Any value
   you leave EMPTY is filled in automatically from the main
   project's .env (parent folder) when that file exists, so you
   normally do not need to edit anything:
   - OPENCODE_API_KEY is REQUIRED (the gateway rejects keyless
     requests with a misleading 429 - verified by live test on
     2026-12-25).
   - PROXY_API_KEY protects the proxy: since it is exposed publicly,
     set it (or let it come from the main .env).  Without it, anyone
     who finds your URL can spend your OpenCode quota.

3. Double-click start.bat.  Two things happen:
   - the proxy starts in its own "keypool-proxy" window;
   - this window opens a public ngrok tunnel and prints the URL
     (https://....ngrok-free.dev).

4. Point any OpenAI-compatible client at:
        https://<your-url>.ngrok-free.dev/v1
   with  Authorization: Bearer <your PROXY_API_KEY>
   (model: deepseek-v4.1-flash-free, or any free model from /v1/models;
   the bare path /chat/completions also works - v5.2.0 accepts both).

5. Stop: Ctrl+C in this window closes the tunnel only; close the
   "keypool-proxy" window to stop the server.  NOTE: the free ngrok
   plan gives a NEW random URL on every restart - re-share it, or
   claim one free static domain in the ngrok dashboard to keep it
   permanent.

WHAT YOU CAN EDIT IN config.bat
-------------------------------
  OPENCODE_API_KEY     your key (required; falls back to main .env)
  OPENCODE_API_KEYS    optional extra keys (comma separated) for quota
                       failover: when one account hits its free limit,
                       the proxy cools it down and rotates to the next
  HOST / PORT          where the local server listens
  DEFAULT_MODEL        model used when the client names none
  SESSION_MINT         leave unset for the default: session ids are
                       minted locally in OpenCode's exact format
  SESSION_IDS          optional pinned session ids (comma separated;
                       win over minting)
  FALLBACK_SESSION_ID  LEGACY mode only (SESSION_MINT=false): used if
                       the automatic session scan finds nothing
  PROXY_API_KEY        password YOUR clients must send; recommended
                       now that the tunnel is always public

NOTES
-----
- The opencode free tier allows ~1 concurrent generation per account,
  so the proxy queues requests and runs them one at a time.
- Requires Node.js on PATH (nodejs.org) and ngrok.exe + authtoken
  (one-time).  No other dependencies.
- src/ and tools/body-logger.js are copies of the main project's files
  - if you change the main project later, re-copy them here to pick up
  fixes.
- Everything in this folder can be deleted safely; the main project
  in the parent folder is untouched.