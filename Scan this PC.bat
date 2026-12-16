@echo off
rem Reads which games the launchers on this PC have installed and writes pc-library.json next to this file.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scan-pc.ps1"
pause
