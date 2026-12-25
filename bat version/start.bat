@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title keypool-proxy (bat version)

rem --- load your settings (edit config.bat, not this file) ---
call config.bat

rem --- safety defaults if a line was accidentally deleted ---
if "%HOST%"=="" set "HOST=127.0.0.1"
if "%PORT%"=="" set "PORT=8787"

echo ==============================================
echo   keypool-proxy - bat version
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
    echo [WARNING] No OpenCode API key is set in config.bat
    echo           ^(OPENCODE_API_KEY or OPENCODE_API_KEYS^).
    echo           The opencode gateway rejects keyless requests
    echo           ^(verified: 429 even with a perfect CLI shape^).
    echo           Open config.bat in Notepad, paste your oc_sk_ key(s^),
    echo           save, and run start.bat again.
    echo.
)

echo Starting on http://%HOST%:%PORT%
echo Clients use the OpenAI-compatible endpoint:  http://%HOST%:%PORT%/v1
echo Stop the server with Ctrl+C , or by closing this window.
echo.

node src\server.js

echo.
echo ==============================================
echo   Server stopped.
echo ==============================================
pause
