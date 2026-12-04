@echo off
rem Foil Lab local server: serves this folder on http://localhost:8141 (this computer only, not your network).
rem Uses tools\serve.py: no browser caching (a plain reload shows the latest edits) and only one server per port.
rem Double-click to start. Close this window to stop.
cd /d "%~dp0"
set PORT=8141
set URL=http://localhost:%PORT%/?water=refractive
title Foil Lab - %URL%
echo.
echo   Foil Lab running at %URL%
echo   (a normal reload shows the latest edits; close this window to stop)
echo.

where py >nul 2>nul
if %errorlevel%==0 (
  py tools\serve.py %PORT%
  goto :end
)
python -c "import http.server" >nul 2>nul
if %errorlevel%==0 (
  python tools\serve.py %PORT%
  goto :end
)
where npx >nul 2>nul
if %errorlevel%==0 (
  npx --yes http-server -p %PORT% -a 127.0.0.1 -c-1
  goto :end
)
echo   Couldn't find Python or Node.js. Install Python from https://www.python.org/downloads/ and run this again.
:end
pause
