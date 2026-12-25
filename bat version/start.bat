@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title keypool-proxy (bat version - public)

rem --- load your settings from config.txt (plain NAME=value lines;
rem --- # starts a comment; an EMPTY value stays unset so secrets.txt
rem --- below can fill it)
if exist config.txt (
    for /f "tokens=1,* eol=# delims==" %%a in ('type config.txt') do if not "%%b"=="" set "%%a=%%b"
)

rem --- safety defaults if a line was accidentally deleted ---
if "%HOST%"=="" set "HOST=127.0.0.1"
if "%PORT%"=="" set "PORT=8787"

rem --- fill any value left EMPTY in config.txt from secrets.txt (this
rem --- folder only).  The bat version is standalone: it NEVER reads the
rem --- main project's .env.  secrets.txt is gitignored, so your keys
rem --- stay on this PC.  A value set in config.txt always wins (empty
rem --- lines never define the variable, which is what the tests below
rem --- check).
if exist secrets.txt (
    for /f "tokens=1,* delims==" %%a in ('findstr /b /c:"OPENCODE_API_KEY=" "secrets.txt" 2^>nul') do if not defined OPENCODE_API_KEY set "OPENCODE_API_KEY=%%b"
    for /f "tokens=1,* delims==" %%a in ('findstr /b /c:"OPENCODE_API_KEYS=" "secrets.txt" 2^>nul') do if not defined OPENCODE_API_KEYS set "OPENCODE_API_KEYS=%%b"
    for /f "tokens=1,* delims==" %%a in ('findstr /b /c:"PROXY_API_KEY=" "secrets.txt" 2^>nul') do if not defined PROXY_API_KEY set "PROXY_API_KEY=%%b"
)

echo ==============================================
echo   keypool-proxy - bat version (public via ngrok)
echo ==============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js was not found in PATH.
    echo         Install it from https://nodejs.org , then run me again.
    echo.
    pause
    exit /b 1
)

if "%OPENCODE_API_KEY%"=="" if "%OPENCODE_API_KEYS%"=="" (
    echo [WARNING] No OpenCode API key is set in config.txt or in
    echo           secrets.txt.  The opencode gateway rejects
    echo           keyless requests ^(verified: 429 even with a perfect
    echo           CLI shape^).  Set one and run start.bat again.
    echo.
)

rem --- locate ngrok: this folder's bin first, else the main repo's bin
rem --- (relative on purpose: the cd at the top guarantees we sit in
rem --- this folder, and %~dp0 can be relative when started oddly)
set "NGROK=bin\ngrok.exe"
if not exist "%NGROK%" set "NGROK=..\bin\ngrok.exe"
if not exist "%NGROK%" (
    echo [ERROR] ngrok.exe not found.
    echo         Download ngrok for Windows from https://ngrok.com/download
    echo         and put ngrok.exe into a "bin" folder next to this file,
    echo         or into the "bin" folder of the main keypool-proxy repo.
    echo.
    pause
    exit /b 1
)

rem --- one-time ngrok authtoken check ---
"%NGROK%" config check >nul 2>&1
if errorlevel 1 (
    echo [WARNING] ngrok has no authtoken configured yet. One-time setup:
    echo   1. Sign up free at https://ngrok.com
    echo   2. Open https://dashboard.ngrok.com/get-started/your-authtoken
    echo   3. Run:  "%NGROK%" config add-authtoken YOUR_TOKEN
    echo   4. Run start.bat again
    echo.
    pause
    exit /b 1
)

if "%PROXY_API_KEY%"=="" (
    echo [WARNING] PROXY_API_KEY is not set - the proxy is about to be
    echo           PUBLIC: anyone who finds the ngrok URL could spend
    echo           your OpenCode quota.  Set PROXY_API_KEY in secrets.txt
    echo           ^(copy secrets.example.txt to secrets.txt and edit it^).
    echo.
)

rem --- start the proxy in its own window (cmd /k keeps the window open
rem --- even if the server exits with an error, so messages stay readable)
start "keypool-proxy" cmd /k "node src\server.js"
timeout /t 2 /nobreak >nul

echo Opening public tunnel to port %PORT% ...
echo ngrok prints the public URL below ^(https://....ngrok-free.dev^).
echo Share that URL - clients also need your PROXY_API_KEY as their
echo Bearer token.  Ctrl+C here closes the tunnel only; to stop the
echo server itself, close the "keypool-proxy" window.
echo.

"%NGROK%" http %PORT%

echo.
echo ==============================================
echo   Tunnel closed.  If the proxy should stop too,
echo   close the "keypool-proxy" window.
echo ==============================================
pause
