@echo off
rem One-time set-up: SpotLootWin fetches new free-games lists and new versions from GitHub by itself after this.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-updates.ps1"
echo.
pause
