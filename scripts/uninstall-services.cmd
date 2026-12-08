@echo off
setlocal
set "WS=%~dp0"
set "NSSM=%WS%tools\nssm-2.24\win64\nssm.exe"

if "%~1"=="elevated" goto :remove

echo Requesting administrator privileges. Approve the UAC prompt.
powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList 'elevated' -Verb RunAs"
if errorlevel 1 goto :manual
exit /b 0

:manual
echo [X] Auto-elevation failed.
echo Right-click this file and choose "Run as administrator".
pause
exit /b 1

:remove
net session >nul 2>&1
if errorlevel 1 goto :manual
for %%S in (EverythingMain EverythingNotes EverythingSpreadsheet) do (
  "%NSSM%" stop %%S >nul 2>&1
  "%NSSM%" remove %%S confirm >nul 2>&1
  echo removed %%S
)
pause
