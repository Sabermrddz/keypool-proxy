@echo off
rem ======================================================================
rem  keypool-proxy - "bat version" settings.  EDIT THIS FILE, SAVE IT,
rem  then double-click start.bat again.  (start.bat needs no editing.)
rem ======================================================================

rem --- REQUIRED: your OpenCode API key (starts with oc_sk_) -----------
rem --- The gateway rejects keyless requests with a misleading 429,
rem --- verified by live test on 2026-12-25.  This one is mandatory.
set "OPENCODE_API_KEY="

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
rem --- Empty = no password (any local program may use the proxy).
set "PROXY_API_KEY="

rem --- Known-good internals (change only if you know why) --------------
set "OPENCODE_CLIENT_MODE=envelope"
set "OPENCODE_ENVELOPE_AUTH=true"
set "GATEWAY_MAX_CONCURRENT=1"
set "SESSION_ROTATE_RETRIES=5"
set "PROXY_LOG_BODIES=false"
