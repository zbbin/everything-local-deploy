@echo off
setlocal
set "URL=http://127.0.0.1:8099/api/updates"

if /i "%~1"=="elevated" goto :restart

echo Requesting administrator privileges. Approve the UAC prompt.
powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList 'elevated' -Verb RunAs"
if errorlevel 1 goto :manual
exit /b 0

:manual
echo [X] Auto-elevation failed.
echo Right-click this file and choose "Run as administrator".
pause
exit /b 1

:restart
net session >nul 2>&1
if errorlevel 1 goto :manual
echo Restarting EverythingMain service to load the new code...
net stop EverythingMain
net start EverythingMain
timeout /t 5 /nobreak >nul

echo.
echo === service ===
sc query EverythingMain

echo.
echo === update check (runs once at startup) ===
curl -s --max-time 20 "%URL%"
echo.
echo.
echo Expected: JSON containing _checked or _offline, NOT _error.
echo _offline means GitHub was unreachable at startup; click "Recheck" on the page.
echo.
echo Now open http://127.0.0.1:8099/ in your browser.
pause
