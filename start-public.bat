@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title keypool-proxy public (ngrok)

rem --- read PORT from .env if present (fallback 8787) ---
set "PORT=8787"
for /f "tokens=1,* delims==" %%a in ('findstr /b /c:"PORT=" .env 2^>nul') do set "PORT=%%b"

if not exist bin\ngrok.exe (
    echo [ERROR] bin\ngrok.exe not found.
    echo         Download ngrok for Windows from https://ngrok.com/download
    echo         and put ngrok.exe into the "bin" folder next to this file.
    echo.
    pause
    exit /b 1
)

rem --- one-time ngrok authtoken check ---
bin\ngrok.exe config check >nul 2>&1
if errorlevel 1 (
    echo [WARNING] ngrok has no authtoken configured yet. One-time setup:
    echo   1. Sign up free at https://ngrok.com
    echo   2. Open https://dashboard.ngrok.com/get-started/your-authtoken
    echo   3. Run:  bin\ngrok.exe config add-authtoken YOUR_TOKEN
    echo   4. Run start-public.bat again
    echo.
    pause
    exit /b 1
)

rem --- make sure a downstream key is set before going public ---
findstr /b /c:"PROXY_API_KEY=" .env >nul 2>&1
if errorlevel 1 (
    echo [WARNING] PROXY_API_KEY is not set in .env - the proxy will be
    echo           open to anyone who finds the ngrok URL.
    echo           Add  PROXY_API_KEY=some-secret  to .env first.
    echo.
)

rem --- start the proxy in its own window ---
start "keypool-proxy" cmd /c "npm start"
timeout /t 2 /nobreak >nul

echo.
echo Opening public tunnel to port %PORT% ...
echo ngrok prints the public URL below ^(https://....ngrok-free.app^).
echo Share that URL - clients also need your PROXY_API_KEY from .env
echo as their Bearer token. Ctrl+C here closes the tunnel only.
echo.

bin\ngrok.exe http %PORT%

echo.
echo Tunnel closed.
pause