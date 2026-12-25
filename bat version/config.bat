@echo off
rem ======================================================================
rem  keypool-proxy - "bat version" settings.  EDIT THIS FILE, SAVE IT,
rem  then double-click start.bat again.  (start.bat needs no editing.)
rem
rem  start.bat always opens a public ngrok tunnel, and fills in any
rem  value left EMPTY below from the main project's .env (parent
rem  folder) when that file exists - config.bat values always win.
rem ======================================================================

rem --- REQUIRED: your OpenCode API key (starts with oc_sk_) -----------
rem --- The gateway rejects keyless requests with a misleading 429,
rem --- verified by live test on 2026-12-25.  This one is mandatory.
set "OPENCODE_API_KEY="

rem --- Optional: more account keys for quota failover -------------------
rem --- Comma separated; takes precedence over OPENCODE_API_KEY above.
rem --- A quota 429 cools the used key (default 60s) and the next attempt
rem --- rotates to the next key; 401/403 marks a key permanently bad.
rem --- Leave empty to run with the single key above.
rem set "OPENCODE_API_KEYS="

rem --- Where the local server listens ----------------------------------
set "HOST=127.0.0.1"
set "PORT=8787"

rem --- Model used when the client does not name one --------------------
set "DEFAULT_MODEL=deepseek-v4.1-flash-free"

rem --- Session ids -------------------------------------------------------
rem --- By default the proxy MINTS OpenCode-format session ids locally
rem --- (exact CLI algorithm; nothing to capture).  The two settings
rem --- below are LEGACY mode, used only when SESSION_MINT=false:
rem --- SESSION_IDS pins specific ids; FALLBACK_SESSION_ID is used when
rem --- the opencode CLI log scan finds nothing.
rem set "SESSION_MINT=false"
set "SESSION_IDS="
set "FALLBACK_SESSION_ID=ses_d5c88de14ffePZYE2Z5OpahjVO"

rem --- Optional password YOUR downstream clients must send -------------
rem --- Empty = no password.  Since start.bat exposes the proxy publicly
rem --- via ngrok, SET THIS (or let it come from the main .env): without
rem --- it, anyone who finds the URL can spend your OpenCode quota.
set "PROXY_API_KEY="

rem --- Known-good internals (change only if you know why) --------------
set "OPENCODE_CLIENT_MODE=envelope"
set "OPENCODE_ENVELOPE_AUTH=true"
set "GATEWAY_MAX_CONCURRENT=1"
set "SESSION_ROTATE_RETRIES=5"
set "PROXY_LOG_BODIES=false"
