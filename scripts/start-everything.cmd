@echo off
set "WS=%~dp0"
start "Everything Local" /min node "%WS%everything-server.mjs" --port 8099 --offline
ping -n 2 127.0.0.1 >nul
start "" "http://127.0.0.1:8099/"
