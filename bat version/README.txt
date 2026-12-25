keypool-proxy - "bat version" (public via ngrok)
=================================================

A double-clickable copy of the keypool-proxy project that ALWAYS runs
with a public ngrok tunnel.  No npm install needed - it uses only
Node.js built-ins (the src folder is a verbatim copy of the main
project's code, kept in sync - currently v5.2.0).

HOW TO USE
----------
1. Double-click start.bat.  Two things happen:
   - the proxy starts in its own "keypool-proxy" window;
   - this window opens a public ngrok tunnel and prints the URL
     (https://....ngrok-free.dev).

2. Point any OpenAI-compatible client at:
        https://<your-url>.ngrok-free.dev/v1
   with  Authorization: Bearer <your PROXY_API_KEY>
   (model: deepseek-v4.1-flash-free, or any free model from /v1/models;
   the bare path /chat/completions also works - v5.2.0 accepts both).

3. Stop: Ctrl+C in this window closes the tunnel only; close the
   "keypool-proxy" window to stop the server.  NOTE: the free ngrok
   plan gives a NEW random URL on every restart - re-share it, or
   claim one free static domain in the ngrok dashboard to keep it
   permanent.

CHANGING SETTINGS - edit config.txt
-----------------------------------
Right-click config.txt -> Edit (Notepad).  Lines look like:

    PROXY_API_KEY=my-secret
    OPENCODE_API_KEYS=oc_sk_account1,oc_sk_account2

Rules: NAME=value, no spaces around the =, # starts a comment.
Save the file, then restart start.bat.  A line left EMPTY is filled
automatically from the main project's .env (parent folder), so the
proxy works with zero editing - only set values here when you want
the bat version to differ from the main project.

The useful settings:
  OPENCODE_API_KEY     your OpenCode key (required; empty = from .env)
  OPENCODE_API_KEYS    extra accounts, comma separated, for quota
                       failover (one account limit-hit -> proxy cools
                       it 60s and rotates to the next)
  PROXY_API_KEY        password YOUR clients must send.  RECOMMENDED:
                       the tunnel is public, so without a password
                       anyone who finds the URL can spend your quota
  HOST / PORT          where the local server listens
  DEFAULT_MODEL        model used when the client names none

Everything else in config.txt (session ids, logging, concurrency) has
known-good defaults - leave them alone.

CHECK WHAT'S LOADED
-------------------
With the proxy running, open http://127.0.0.1:8787/status in a browser:
it shows the version, your key pool (masked keys + status), and
whether a client password is required.

NOTES
-----
- Requires Node.js on PATH (nodejs.org) and ngrok.exe + its one-time
  free authtoken (already set up on this machine; ngrok.exe is taken
  from the main repo's bin folder automatically).
- The opencode free tier allows ~1 concurrent generation per account,
  so the proxy queues requests and runs them one at a time.
- src/ and tools/body-logger.js are copies of the main project's files
  - if you change the main project later, re-copy them here to pick up
  fixes.
- Everything in this folder can be deleted safely; the main project
  in the parent folder is untouched.