@echo off
start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" --ignore-gpu-blocklist --enable-gpu-rasterization --use-angle=d3d11 "http://127.0.0.1:8099/video-studio/"
