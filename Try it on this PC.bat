@echo off
rem Starts SpotLootWin on this PC and opens it in your browser. Keep this window open while you use it.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1"
echo.
echo The app has stopped. If you see an error above, copy it and send it to Claude.
pause
