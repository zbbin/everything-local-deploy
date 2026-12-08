@echo off
setlocal
set "WS=%~dp0"

if "%~1"=="elevated" goto :install

echo Requesting administrator privileges. Approve the UAC prompt.
powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList 'elevated' -Verb RunAs"
if errorlevel 1 goto :manual
exit /b 0

:manual
echo [X] Auto-elevation failed.
echo Right-click this file and choose "Run as administrator".
pause
exit /b 1

:install
net session >nul 2>&1
if errorlevel 1 goto :manual
echo Running installer with administrator privileges...
powershell -NoProfile -ExecutionPolicy Bypass -File "%WS%install-services.ps1" > "%WS%install-services.log" 2>&1
type "%WS%install-services.log"
echo.
echo Log: %WS%install-services.log
pause
